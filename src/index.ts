#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const BASE = "https://api.sendgrid.com/v3";
const RATE_LIMIT_MS = 200;
let lastRequestTime = 0;

function getKey(): string {
  const key = process.env.SENDGRID_API_KEY;
  if (!key) throw new Error("SENDGRID_API_KEY required");
  return key;
}

async function sgFetch(path: string, method = "GET", body?: any): Promise<any> {
  const now = Date.now();
  const elapsed = now - lastRequestTime;
  if (elapsed < RATE_LIMIT_MS) await new Promise((r) => setTimeout(r, RATE_LIMIT_MS - elapsed));
  lastRequestTime = Date.now();

  const opts: RequestInit = {
    method,
    headers: { Authorization: `Bearer ${getKey()}`, "Content-Type": "application/json" },
  };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(`${BASE}${path}`, opts);
  if (!res.ok) {
    const err = await res.text().catch(() => "");
    throw new Error(`SendGrid error: ${res.status} — ${err.slice(0, 500)}`);
  }
  const text = await res.text();
  return text ? JSON.parse(text) : {};
}

const server = new McpServer({ name: "mcp-sendgrid", version: "1.0.0" });

server.tool(
  "send_email",
  "Send an email via SendGrid.",
  {
    to: z.string().describe("Recipient email"),
    toName: z.string().optional(),
    from: z.string().describe("Sender email (must be verified in SendGrid)"),
    fromName: z.string().optional(),
    subject: z.string(),
    text: z.string().optional().describe("Plain text body"),
    html: z.string().optional().describe("HTML body"),
    replyTo: z.string().optional(),
  },
  async ({ to, toName, from, fromName, subject, text, html, replyTo }) => {
    const body: any = {
      personalizations: [{ to: [{ email: to, name: toName }] }],
      from: { email: from, name: fromName },
      subject,
      content: [],
    };
    if (text) body.content.push({ type: "text/plain", value: text });
    if (html) body.content.push({ type: "text/html", value: html });
    if (!text && !html) throw new Error("Provide text or html body");
    if (replyTo) body.reply_to = { email: replyTo };

    await sgFetch("/mail/send", "POST", body);
    return { content: [{ type: "text" as const, text: JSON.stringify({ status: "sent", to, subject }) }] };
  }
);

server.tool(
  "list_contacts",
  "List or search email contacts.",
  {
    query: z.string().optional().describe("SGQL query (e.g. \"email LIKE '%@gmail.com'\")"),
  },
  async ({ query }) => {
    if (query) {
      const data = await sgFetch("/marketing/contacts/search", "POST", { query });
      return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
    }
    const data = await sgFetch("/marketing/contacts?page_size=50");
    return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
  }
);

server.tool(
  "add_contacts",
  "Add or update contacts in SendGrid.",
  {
    contacts: z.array(z.object({
      email: z.string(),
      first_name: z.string().optional(),
      last_name: z.string().optional(),
    })).describe("Array of contacts to add"),
    listIds: z.array(z.string()).optional().describe("Contact list IDs to add to"),
  },
  async ({ contacts, listIds }) => {
    const body: any = { contacts };
    if (listIds) body.list_ids = listIds;
    const data = await sgFetch("/marketing/contacts", "PUT", body);
    return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
  }
);

server.tool(
  "get_stats",
  "Get email sending statistics.",
  {
    startDate: z.string().describe("Start date (YYYY-MM-DD)"),
    endDate: z.string().optional(),
  },
  async ({ startDate, endDate }) => {
    let path = `/stats?start_date=${startDate}`;
    if (endDate) path += `&end_date=${endDate}`;
    const data = await sgFetch(path);
    return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
  }
);

server.tool(
  "list_templates",
  "List email templates.",
  {
    generations: z.enum(["legacy", "dynamic"]).default("dynamic"),
  },
  async ({ generations }) => {
    const data = await sgFetch(`/templates?generations=${generations}&page_size=50`);
    return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => { console.error("Fatal:", err); process.exit(1); });
