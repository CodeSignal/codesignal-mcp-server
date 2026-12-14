import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { executeQuery } from "@/lib/codesignal/client";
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
      totalCount: 500,
      hasNextPage: true,
      returnedCount: 2,
    });
    expect(
      result.certifiedAssessments.map((a: { title: string }) => a.title),
    ).toEqual(["Zeta", "Alpha"]);
  });
});
