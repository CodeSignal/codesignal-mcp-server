import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { beforeAll, describe, expect, it } from "vitest";
import { registerAllTools } from "@/lib/tools/registry";

const PAGE_SIZES: Record<string, { maximum: number; default: number }> = {
  list_test_sessions: { maximum: 20, default: 20 },
  list_interviews: { maximum: 20, default: 20 },
  list_test_labels: { maximum: 20, default: 20 },
  list_certified_assessments: { maximum: 20, default: 20 },
  list_interview_templates: { maximum: 50, default: 25 },
  list_tests: { maximum: 100, default: 25 },
};

type FirstProperty = { maximum?: number; default?: number };

let firstByTool: Map<string, FirstProperty>;

beforeAll(async () => {
  const server = new McpServer({ name: "test", version: "0.0.0" });
  registerAllTools(server);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientTransport);

  const { tools } = await client.listTools();
  firstByTool = new Map(
    tools.flatMap((tool) => {
      const first = tool.inputSchema.properties?.first as FirstProperty | undefined;
      return first ? [[tool.name, first]] : [];
    }),
  );
});

describe("list tool page sizes", () => {
  it("covers every tool that takes a page size", () => {
    expect([...firstByTool.keys()].sort()).toEqual(Object.keys(PAGE_SIZES).sort());
  });

  it.each(Object.entries(PAGE_SIZES))(
    "advertises the API's page size limit for %s",
    (name, expected) => {
      expect(firstByTool.get(name)).toMatchObject(expected);
    },
  );
});
