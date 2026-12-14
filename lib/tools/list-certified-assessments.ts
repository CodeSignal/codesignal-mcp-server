import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { CODESIGNAL_APP_ORIGIN, executeQuery } from "@/lib/codesignal/client";
import { LIST_FRAMEWORKS } from "@/lib/codesignal/queries";
import {
  API_PAGE_LIMIT,
  errorResult,
  firstSchema,
  resolveUpstreamCredential,
  jsonResult,
  offsetSchema,
} from "./shared";

// Certified assessments are returned by the CodeSignal API as Framework nodes.
interface CertifiedAssessment {
  id: string;
  title: string;
  description: string | null;
  format: string | null;
  duration: number;
  scoringModel: { type: string } | null;
  skillSets: { name: string }[];
}

interface FrameworksPage {
  frameworks: {
    totalCount: number;
    pageInfo: { hasNextPage: boolean };
    frameworks: CertifiedAssessment[];
  };
}

export function registerListCertifiedAssessments(server: McpServer) {
  server.registerTool(
    "list_certified_assessments",
    {
      title: "List Certified Assessments",
      description:
        "List the certified assessments (CodeSignal-built, pre-validated " +
        "assessment blueprints; the CodeSignal API calls these frameworks) " +
        "available to the caller, the same set the CodeSignal " +
        "explore-assessments catalog shows them. Use a returned assessment id " +
        "with create_test_from_certified_assessment to spin up a ready-to-send " +
        "test. Results are sorted by title and paginated; use globalFilter to " +
        "narrow by title. Durations are milliseconds. Each assessment includes " +
        "a url linking to its page in the explore-assessments catalog.",
      inputSchema: {
        globalFilter: z
          .string()
          .optional()
          .describe("Case-insensitive filter on assessment title."),
        first: firstSchema(API_PAGE_LIMIT),
        offset: offsetSchema,
      },
      annotations: { readOnlyHint: true },
    },
    async ({ globalFilter, first, offset }, extra) => {
      try {
        const apiKey = await resolveUpstreamCredential(extra.authInfo);
        const { frameworks } = await executeQuery<FrameworksPage>(
          apiKey,
          LIST_FRAMEWORKS,
          { globalFilter, first, offset },
        );

        // Attach the explore-assessments deep link so consumers link to the
        // canonical page instead of reconstructing the URL from the id.
        const page = frameworks.frameworks.map((a) => ({
          ...a,
          url: `${CODESIGNAL_APP_ORIGIN}/explore-assessments/${a.id}`,
        }));

        return jsonResult({
          totalCount: frameworks.totalCount,
          offset,
          first,
          returnedCount: page.length,
          hasNextPage: frameworks.pageInfo.hasNextPage,
          certifiedAssessments: page,
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  );
}
