import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CredentialKind } from "@/lib/auth";
import { executeQuery } from "@/lib/codesignal/client";
import { GET_TEST, GET_USER } from "@/lib/codesignal/queries";
import { registerGetTest } from "@/lib/tools/get-test";
import { registerGetUser } from "@/lib/tools/get-user";

vi.mock("@/lib/codesignal/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/codesignal/client")>()),
  executeQuery: vi.fn(),
}));

vi.mock("@/lib/oauth/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/oauth/config")>()),
  getOAuthConfig: () => ({}),
}));

vi.mock("@/lib/oauth/exchangeToken", () => ({
  exchangeForApiToken: vi.fn(async () => "exchanged-key"),
}));

const executeQueryMock = vi.mocked(executeQuery);

async function callTool(
  credential: CredentialKind,
  name: string,
  args: Record<string, unknown>,
) {
  const server = new McpServer({ name: "test", version: "0.0.0" });
  registerGetTest(server);
  registerGetUser(server);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);

  const send = clientTransport.send.bind(clientTransport);
  clientTransport.send = (message) =>
    send(message, {
      authInfo: {
        token: "test-token",
        clientId: "test",
        scopes: [],
        extra: { credential },
      },
    });

  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientTransport);
  return client.callTool({ name, arguments: args });
}

beforeEach(() => {
  executeQueryMock.mockReset();
  executeQueryMock.mockResolvedValue({});
});

describe("company fields by credential", () => {
  it("requests a test's author with an API key but not with OAuth", async () => {
    await callTool("apiKey", "get_test", { id: "t1" });
    await callTool("user", "get_test", { id: "t1" });

    expect(executeQueryMock).toHaveBeenNthCalledWith(1, "test-token", GET_TEST, {
      id: "t1",
      includeAuthor: true,
    });
    expect(executeQueryMock).toHaveBeenNthCalledWith(
      2,
      "exchanged-key",
      GET_TEST,
      { id: "t1", includeAuthor: false },
    );
  });

  it("requests a user's company fields with an API key but not with OAuth", async () => {
    await callTool("apiKey", "get_user", { userId: "u1" });
    await callTool("user", "get_user", { userId: "u1" });

    expect(executeQueryMock).toHaveBeenNthCalledWith(1, "test-token", GET_USER, {
      userId: "u1",
      includeCompanyFields: true,
    });
    expect(executeQueryMock).toHaveBeenNthCalledWith(
      2,
      "exchanged-key",
      GET_USER,
      { userId: "u1", includeCompanyFields: false },
    );
  });
});
