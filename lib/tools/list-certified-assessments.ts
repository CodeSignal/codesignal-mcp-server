import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  CODESIGNAL_APP_ORIGIN,
  CodeSignalApiError,
  executeQuery,
} from "@/lib/codesignal/client";
import {
  LIST_COMPANY_TEST_FRAMEWORKS,
  LIST_FRAMEWORKS,
} from "@/lib/codesignal/queries";
import {
  API_PAGE_LIMIT,
  errorResult,
  firstSchema,
  resolveUpstreamCredential,
  jsonResult,
  offsetSchema,
} from "./shared";

// companyTests has no page-size cap; this is our scan batch size.
const SCAN_PAGE_SIZE = 100;
const DEFAULT_MAX_TESTS = 2000;
const MAX_TESTS_LIMIT = 10000;
// Hard ceiling on page requests so a bad pageInfo can never loop forever.
const MAX_PAGES = 200;
// A worst-case executeQuery is ~35s (two 15s timeouts plus a 429 retry delay),
// so no scan request may start after 20s of the 60s maxDuration.
const SCAN_TIME_BUDGET_MS = 20_000;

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

interface CompanyTestsPage {
  companyTests: {
    totalCount: number;
    pageInfo: { hasNextPage: boolean };
    tests: { id: string; framework: CertifiedAssessment | null }[];
  };
}

interface DerivedAssessment extends CertifiedAssessment {
  usedByTestCount: number;
  exampleTestId: string;
}

// Fallback path: derive assessments from company-owned test nodes, which only
// needs company_test_read. Dedupes by id and counts usage.
async function collectViaCompanyTests(
  apiKey: string,
  companyId: string | undefined,
  maxTests: number,
  deadline: number,
): Promise<{
  assessments: DerivedAssessment[];
  scannedTestCount: number;
  totalTestCount: number;
  truncatedBy: "max_tests" | "time_limit" | null;
}> {
  const byId = new Map<string, DerivedAssessment>();
  let offset = 0;
  let scannedTestCount = 0;
  let totalTestCount = 0;
  let truncatedBy: "max_tests" | "time_limit" | null = null;

  for (let page = 0; page < MAX_PAGES; page++) {
    const remaining = maxTests - scannedTestCount;
    if (remaining <= 0) {
      truncatedBy = "max_tests";
      break;
    }
    if (Date.now() >= deadline) {
      truncatedBy = "time_limit";
      break;
    }
    const data = await executeQuery<CompanyTestsPage>(
      apiKey,
      LIST_COMPANY_TEST_FRAMEWORKS,
      { companyId, first: Math.min(SCAN_PAGE_SIZE, remaining), offset },
    );
    const { tests, totalCount, pageInfo } = data.companyTests;
    totalTestCount = totalCount;

    for (const test of tests) {
      scannedTestCount++;
      if (!test.framework) {
        continue;
      }
      const existing = byId.get(test.framework.id);
      if (existing) {
        existing.usedByTestCount++;
      } else {
        byId.set(test.framework.id, {
          ...test.framework,
          usedByTestCount: 1,
          exampleTestId: test.id,
        });
      }
    }

    if (!pageInfo.hasNextPage) {
      break;
    }
    offset += tests.length;
    if (scannedTestCount >= maxTests) {
      truncatedBy = "max_tests";
      break;
    }
  }

  return {
    assessments: [...byId.values()],
    scannedTestCount,
    totalTestCount,
    truncatedBy,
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
        "available to the company. Use a returned assessment id with " +
        "create_test_from_certified_assessment to spin up a ready-to-send test. " +
        "Results are sorted by title and paginated; a company can have hundreds " +
        "of assessments, so use globalFilter to narrow by title. Prefers the " +
        "direct frameworks query (needs the framework_read permission); if the " +
        "key lacks it, falls back to deriving assessments from existing company " +
        "tests — in that mode, assessments not attached to any test are not " +
        "listed. Durations are milliseconds. Each assessment includes a url " +
        "linking to its page in the CodeSignal explore-assessments catalog.",
      inputSchema: {
        companyId: z
          .string()
          .optional()
          .describe(
            "Company ID, used only by the fallback test scan. Omit to use " +
              "the key's company; the direct query is always scoped to the " +
              "key's company.",
          ),
        globalFilter: z
          .string()
          .optional()
          .describe("Case-insensitive filter on assessment title."),
        first: firstSchema(API_PAGE_LIMIT),
        offset: offsetSchema,
        maxTestsToScan: z
          .number()
          .int()
          .min(1)
          .max(MAX_TESTS_LIMIT)
          .default(DEFAULT_MAX_TESTS)
          .describe(
            "Fallback only: max company tests to scan when deriving " +
              "assessments from test nodes. Raise this if scanTruncatedBy is " +
              "max_tests.",
          ),
      },
      annotations: { readOnlyHint: true },
    },
    async (args, extra) => {
      // Set before the token exchange and frameworks query; they count against maxDuration too.
      const deadline = Date.now() + SCAN_TIME_BUDGET_MS;
      try {
        const apiKey = await resolveUpstreamCredential(extra.authInfo);
        const { companyId, globalFilter, first, offset, maxTestsToScan } = args;

        let source: "frameworks_query" | "company_tests";
        let assessments: CertifiedAssessment[];
        let totalCount: number;
        let hasNextPage: boolean;
        let scanMeta: Record<string, unknown> = {};

        try {
          const { frameworks } = await executeQuery<FrameworksPage>(
            apiKey,
            LIST_FRAMEWORKS,
            { globalFilter, first, offset },
          );
          source = "frameworks_query";
          assessments = frameworks.frameworks;
          totalCount = frameworks.totalCount;
          hasNextPage = frameworks.pageInfo.hasNextPage;
        } catch (error) {
          const denied =
            error instanceof CodeSignalApiError && error.code === "FORBIDDEN";
          if (!denied) {
            throw error;
          }
          const result = await collectViaCompanyTests(
            apiKey,
            companyId,
            maxTestsToScan,
            deadline,
          );
          // companyTests cannot filter on framework fields, so filter on title
          // client-side here; the direct path is filtered by the server.
          const filter = globalFilter?.toLowerCase();
          const matched = (
            filter
              ? result.assessments.filter((a) =>
                  a.title.toLowerCase().includes(filter),
                )
              : result.assessments
          ).sort((a, b) => a.title.localeCompare(b.title));
          source = "company_tests";
          assessments = matched.slice(offset, offset + first);
          totalCount = matched.length;
          hasNextPage = offset + first < matched.length;
          let note =
            "Key lacks framework_read; assessments derived from existing " +
            "company tests. Assessments not used by any test are not included.";
          if (result.truncatedBy === "time_limit") {
            note +=
              " The scan hit its time limit, so this list is partial and its " +
              "pages can differ between calls. Raising maxTestsToScan won't " +
              "extend the time limit, and a retry isn't likely to get further.";
          }
          scanMeta = {
            note,
            scannedTestCount: result.scannedTestCount,
            totalTestCount: result.totalTestCount,
            scanTruncated: result.truncatedBy !== null,
            scanTruncatedBy: result.truncatedBy,
          };
        }

        // Attach the explore-assessments deep link so consumers link to the
        // canonical page instead of reconstructing the URL from the id.
        const page = assessments.map((a) => ({
          ...a,
          url: `${CODESIGNAL_APP_ORIGIN}/explore-assessments/${a.id}`,
        }));

        return jsonResult({
          source,
          ...scanMeta,
          totalCount,
          offset,
          first,
          returnedCount: page.length,
          hasNextPage,
          certifiedAssessments: page,
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  );
}
