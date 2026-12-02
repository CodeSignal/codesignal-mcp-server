import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CodeSignalApiError, executeQuery } from "@/lib/codesignal/client";
import { LIST_FRAMEWORKS } from "@/lib/codesignal/queries";
import { registerListCertifiedAssessments } from "@/lib/tools/list-certified-assessments";

vi.mock("@/lib/codesignal/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/codesignal/client")>()),
  executeQuery: vi.fn(),
}));

const executeQueryMock = vi.mocked(executeQuery);

function framework(title: string) {
  return {
    id: title.toLowerCase(),
    title,
    description: null,
    format: null,
    duration: 0,
    scoringModel: null,
    skillSets: [],
  };
}

async function callTool(args: Record<string, unknown>) {
  const server = new McpServer({ name: "test", version: "0.0.0" });
  registerListCertifiedAssessments(server);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);

  const send = clientTransport.send.bind(clientTransport);
  clientTransport.send = (message) =>
    send(message, {
      authInfo: {
        token: "test-key",
        clientId: "test",
        scopes: [],
        extra: { credential: "apiKey" },
      },
    });

  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientTransport);
  const result = await client.callTool({
    name: "list_certified_assessments",
    arguments: args,
  });
  const [{ text }] = result.content as [{ type: "text"; text: string }];
  return JSON.parse(text);
}

beforeEach(() => {
  executeQueryMock.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("list_certified_assessments", () => {
  it("fetches only the requested page from the frameworks query", async () => {
    executeQueryMock.mockResolvedValueOnce({
      frameworks: {
        totalCount: 500,
        pageInfo: { hasNextPage: true },
        frameworks: [framework("Zeta"), framework("Alpha")],
      },
    });

    const result = await callTool({ first: 2, offset: 40 });

    expect(executeQueryMock).toHaveBeenCalledTimes(1);
    expect(executeQueryMock).toHaveBeenCalledWith("test-key", LIST_FRAMEWORKS, {
      globalFilter: undefined,
      first: 2,
      offset: 40,
    });
    expect(result).toMatchObject({
      source: "frameworks_query",
      totalCount: 500,
      hasNextPage: true,
      returnedCount: 2,
    });
    expect(
      result.certifiedAssessments.map((a: { title: string }) => a.title),
    ).toEqual(["Zeta", "Alpha"]);
  });

  it("sorts and pages the fallback's derived assessments by title", async () => {
    executeQueryMock
      .mockRejectedValueOnce(
        new CodeSignalApiError("denied", 200, "FORBIDDEN"),
      )
      .mockResolvedValueOnce({
        companyTests: {
          totalCount: 4,
          pageInfo: { hasNextPage: false },
          tests: [
            { id: "t1", framework: framework("Gamma") },
            { id: "t2", framework: framework("Alpha") },
            { id: "t3", framework: null },
            { id: "t4", framework: framework("Beta") },
          ],
        },
      });

    const result = await callTool({ first: 1, offset: 1 });

    expect(result).toMatchObject({
      source: "company_tests",
      scanTruncated: false,
      totalCount: 3,
      hasNextPage: true,
    });
    expect(
      result.certifiedAssessments.map((a: { title: string }) => a.title),
    ).toEqual(["Beta"]);
  });

  it("stops the fallback test scan at the time limit and marks it truncated", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    executeQueryMock
      .mockRejectedValueOnce(
        new CodeSignalApiError("denied", 200, "FORBIDDEN"),
      )
      .mockImplementationOnce(async () => {
        vi.advanceTimersByTime(30_000);
        return {
          companyTests: {
            totalCount: 5000,
            pageInfo: { hasNextPage: true },
            tests: [{ id: "t1", framework: framework("Alpha") }],
          },
        };
      });

    const result = await callTool({});

    expect(executeQueryMock).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      source: "company_tests",
      scannedTestCount: 1,
      totalTestCount: 5000,
      scanTruncated: true,
      scanTruncatedBy: "time_limit",
      note: expect.stringContaining("won't extend the time limit"),
      totalCount: 1,
    });
  });
});
