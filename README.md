# CodeSignal MCP Server

Remote [MCP](https://modelcontextprotocol.io) server that exposes the [CodeSignal GraphQL API](https://developer.codesignal.com/graphql/types/) as tools for AI agents: tests (assessments), certified assessments, test sessions (candidate attempts and reports), live interviews, interview templates, questions, users, and roles.

Built with Next.js and [`mcp-handler`](https://github.com/vercel/mcp-handler). The official MCP endpoint is served at `https://codesignal.com/api/mcp` over streamable HTTP.

## Authentication

Every request must carry a credential. The server never persists or logs credentials.

### API key (bring your own key)

For clients that support custom headers on remote servers, such as Claude Code, Cursor and Windsurf. The caller's own CodeSignal API key is forwarded to the [CodeSignal GraphQL API](https://developer.codesignal.com/graphql/) on every tool call.

API keys are available on paid CodeSignal plans; see [Creating and Managing API Keys](https://support.codesignal.com/hc/en-us/articles/11151285811223-Creating-and-Managing-API-Keys). Keys carry granular permissions; a permission error from a tool means the key lacks access to that resource.

Provide the key either way:

- `Authorization: Bearer <your CodeSignal API key>` (preferred)
- `X-CodeSignal-Key: <your CodeSignal API key>`

### Sign in with CodeSignal (OAuth)

For MCP clients whose remote-server support is OAuth-only, such as Claude.ai, Claude Desktop and ChatGPT. The user signs in with their CodeSignal account and approves access once; every tool call then runs as that user, limited to their role's permissions. The user's sign-in token is never forwarded to the CodeSignal API. For now, `get_test` leaves out the test's author and `get_user` leaves out company membership for signed-in users; use an API key with the `user.fields.company.read` permission if you need them.

Clients are registered with CodeSignal ahead of time, so there is no dynamic client registration. Each supported client has a public client ID and needs no client secret:

| Client | OAuth client ID |
| --- | --- |
| Claude | `GEv8PbrhX5EDvDREN` |
| ChatGPT | `k6Y9ngkHpcM6h5me9` |

## Connecting from a client

### Claude.ai and Claude Desktop

Add the server as a custom connector, following Anthropic's guide to [custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp). Use these values:

- Server URL: `https://codesignal.com/api/mcp`
- OAuth client: your own, with the Claude client ID from the table above and no client secret

Then connect, sign in to CodeSignal and allow access. On Team and Enterprise plans, an owner adds the connector for the organization first.

### ChatGPT

Add the server as a custom MCP server, following OpenAI's guide to [connecting custom MCP servers](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt). Use these values:

- Server URL: `https://codesignal.com/api/mcp`
- Authentication: OAuth, with the ChatGPT client ID from the table above and no client secret

Then sign in to CodeSignal, allow access and install the plugin. In a conversation, type `@` and pick it to use the tools.

### Clients with custom headers

Any MCP client that supports custom headers on remote servers can connect with an [API key](#api-key-bring-your-own-key).

Claude Code:

```bash
claude mcp add --transport http codesignal https://codesignal.com/api/mcp \
  --header "Authorization: Bearer <your CodeSignal API key>"
```

Cursor, Windsurf, and other clients with `mcpServers`-style JSON config:

```json
{
  "mcpServers": {
    "codesignal": {
      "url": "https://codesignal.com/api/mcp",
      "headers": {
        "Authorization": "Bearer <your CodeSignal API key>"
      }
    }
  }
}
```

## Tools

Read tools (`get_*` / `list_*` / `lookup_*`) are safe; write tools (`create_*` / `edit_*` / `delete_*` / etc.) modify live production data.

- **Company & access**: `get_company`, `get_user`, `list_company_roles`, `get_role`
- **Tests**: `list_tests`, `get_test`, `list_test_labels`, `create_test`, `edit_test`, `duplicate_test`
- **Certified assessments**: `list_certified_assessments`, `get_standardized_test`, `create_test_from_certified_assessment`
- **Test sessions**: `list_test_sessions`, `get_test_session`, `get_standardized_test_session`, `lookup_ats_test_sessions`, `create_test_session`, `resend_test_session`, `reactivate_test_session`, `edit_test_session_duration`, `edit_test_session_expiration`, `set_test_session_reminders`, `archive_test_session`, `unarchive_test_session`, `grade_test_result`, `mark_test_result_graded`, `delete_test_session`
- **Live interviews**: `list_interviews`, `get_interview`, `create_interview`, `edit_interview`, `delete_interview`
- **Interview templates**: `list_interview_templates`, `get_interview_template`, `create_interview_template`, `edit_interview_template`, `delete_interview_template`
- **Questions**: `get_task`

Conventions: timestamps and durations are milliseconds unless a field name says otherwise (e.g. `defaultExpirationTimeInHours`).

## Local development

```bash
pnpm install
cp .env.example .env   # optional dev-only fallback key
pnpm dev
```

The endpoint runs at `http://localhost:6272/api/mcp`. Outside production only, requests without a credential fall back to `CODESIGNAL_API_KEY` from `.env` — treat a local dev server as privileged. To exercise OAuth locally, set the OAuth variables from `.env.example`.

Checks: `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`.

## Deployment

Standard Next.js app — deploy to Vercel (or any Next.js host). In production the dev fallback key is disabled and every caller must bring a credential. API-key auth needs no environment variables. OAuth is enabled by setting `OAUTH_ISSUER_URL`, `OAUTH_CLIENT_ID` and `OAUTH_CLIENT_SECRET`, plus `MCP_RESOURCE_URL` when the server is served from another URL (see `.env.example`); unsetting `OAUTH_ISSUER_URL` turns it off again. `CODESIGNAL_GRAPHQL_URL` overrides the API endpoint.

## Project layout

- `app/api/mcp/route.ts` — MCP endpoint, auth wrapper, server instructions
- `app/.well-known/oauth-protected-resource/[[...path]]/route.ts` — OAuth protected resource metadata (RFC 9728)
- `lib/auth.ts` — credential extraction: OAuth user tokens or API keys (Bearer / `X-CodeSignal-Key`, dev fallback)
- `lib/oauth/` — authorization server discovery, user token verification, token exchange
- `lib/codesignal/` — GraphQL client (timeout, rate-limit retry, sanitized errors), query and mutation documents
- `lib/tools/` — tool registrations (zod input schemas, annotations), shared helpers, registry
- `tests/` — unit tests for credential handling, run against a stubbed authorization server

## License

[Apache-2.0](LICENSE)
