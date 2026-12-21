import { readFileSync } from 'node:fs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema, ListToolsRequestSchema,
  ListResourcesRequestSchema, ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

const server = new Server({ name: 'reply-card', version: '1.1.0' },
  { capabilities: { tools: {}, resources: {} } });
const uri = 'ui://reply-card/codex-v1-1.html';
const html = readFileSync(new URL('./card.html', import.meta.url), 'utf8');
const resource = {
  uri, name: 'Reply Card', mimeType: 'text/html;profile=mcp-app',
  _meta: { ui: { prefersBorder: false }, 'openai/widgetPrefersBorder': false },
};
const text = { type: 'string' };
const list = { type: 'array', items: text };
const tool = {
  name: 'show_reply_card',
  description: '用卡片回复结构化结果或选择题，不重复正文。metrics、kv 每项为“名称：值”。actions 为可直接发送的短句。',
  annotations: { readOnlyHint: true, openWorldHint: false },
  inputSchema: {
    type: 'object', required: ['title'], additionalProperties: false,
    properties: {
      title: text, subtitle: text, badge: text, metrics: list, kv: list,
      steps: list, callout: text, actions: list, multi: { type: 'boolean' },
      questions: {
        type: 'array', items: {
          type: 'object', required: ['q', 'options'],
          properties: { q: text, options: list, multi: { type: 'boolean' } },
        },
      },
    },
  },
  _meta: { ui: { resourceUri: uri, visibility: ['model'] }, 'openai/outputTemplate': uri },
};

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [tool] }));
server.setRequestHandler(ListResourcesRequestSchema, async () => ({ resources: [resource] }));
server.setRequestHandler(ReadResourceRequestSchema, async ({ params }) => {
  if (params.uri !== uri) throw new Error('Unknown card');
  return { contents: [{ ...resource, text: html }] };
});
server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
  if (params.name !== tool.name || !params.arguments?.title) throw new Error('Expected show_reply_card with title');
  return { content: [{ type: 'text', text: 'OK' }], _meta: { card: params.arguments } };
});
await server.connect(new StdioServerTransport());
