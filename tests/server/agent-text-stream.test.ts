import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Agent, type AgentOutput } from '../../src/server/agent/agent';
import { SessionStore } from '../../src/server/session/store';
import type { GatewayClient } from '../../src/core/gateway/client';

/**
 * 回归：正文必须通过 text 事件流式下发。
 *
 * 旧实现把模型的 text-delta 当成 thinking 下发，正文只挂在流末尾那条 complete 上；
 * 前端一旦丢了末尾事件（连接断开、事件被切分丢弃），整轮就变成「只有工具标签、没有文字」。
 * 另外 needsUserInput 分支直接 return，过去连 complete 都不发。
 */

type Responder = (res: http.ServerResponse, index: number) => void;

function startMock(responders: Responder[]): Promise<{ port: number; close: () => void }> {
    let step = 0;
    const server = http.createServer((req, res) => {
        let body = '';
        req.on('data', chunk => (body += chunk));
        req.on('end', () => {
            res.writeHead(200, { 'Content-Type': 'text/event-stream' });
            const index = Math.min(step, responders.length - 1);
            step += 1;
            responders[index](res, index);
            res.write('data: [DONE]\n\n');
            res.end();
        });
    });
    return new Promise(resolve =>
        server.listen(0, '127.0.0.1', () =>
            resolve({ port: (server.address() as any).port, close: () => server.close() }),
        ),
    );
}

function contentChunk(text: string): string {
    return `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: text }, finish_reason: null }] })}\n\n`;
}

function toolCallChunk(id: string, index: number, name: string, args: unknown): string {
    return `data: ${JSON.stringify({
        choices: [{
            index: 0,
            delta: { tool_calls: [{ index, id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] },
            finish_reason: null,
        }],
    })}\n\n`;
}

function finishChunk(reason: string): string {
    return `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: reason }] })}\n\n`;
}

function fakeGateway(): GatewayClient {
    return {
        async callApi(method: string): Promise<unknown> {
            if (method === 'getDevList') return { devList: { d1: { name: '客厅灯', online: true } } };
            return {};
        },
    } as unknown as GatewayClient;
}

async function drain(agent: Agent, input: string): Promise<AgentOutput[]> {
    const outputs: AgentOutput[] = [];
    for await (const output of agent.run(input)) outputs.push(output);
    return outputs;
}

async function setup(mock: { port: number }) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oh-my-sage-text-stream-'));
    const store = new SessionStore(dir);
    const session = await store.createSession();
    const agent = new Agent(fakeGateway(), {
        baseURL: `http://127.0.0.1:${mock.port}/v1`,
        apiKey: 'k',
        model: 'm',
        temperature: 0,
    } as any);
    (agent as any).sessionStore = store;
    agent.setSession(session.id);
    return { agent, store, session, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('正文以 text 事件流式下发，不再伪装成 thinking', async () => {
    const mock = await startMock([
        res => {
            res.write(contentChunk('好的，我先看一下设备。'));
            res.write(toolCallChunk('call_dev', 0, 'get_devices', {}));
            res.write(finishChunk('tool_calls'));
        },
        res => {
            res.write(contentChunk('观影模式建议：关主灯、拉窗帘、开投影。'));
            res.write(finishChunk('stop'));
        },
    ]);
    const { agent, store, session, cleanup } = await setup(mock);

    try {
        const outputs = await drain(agent, '帮我搞一个观影模式');

        const text = outputs
            .filter((output): output is Extract<AgentOutput, { type: 'text' }> => output.type === 'text')
            .map(output => output.content)
            .join('');
        assert.ok(text.includes('我先看一下设备'), '调用工具前的正文必须以 text 事件送达');
        assert.ok(text.includes('观影模式建议'), '末尾的正文必须以 text 事件送达');

        assert.equal(
            outputs.some(output => output.type === 'thinking'),
            false,
            '正文不该再作为 thinking 下发',
        );

        // 客户端靠 toolCallId 把并行工具的结果配对回正确的标签，事件里必须带上
        const toolStart = outputs.find(output => output.type === 'tool_start') as
            | Extract<AgentOutput, { type: 'tool_start' }>
            | undefined;
        const toolResult = outputs.find(output => output.type === 'tool_result') as
            | Extract<AgentOutput, { type: 'tool_result' }>
            | undefined;
        assert.equal(toolStart?.toolCallId, 'call_dev', 'tool_start 必须带 toolCallId');
        assert.equal(toolResult?.toolCallId, 'call_dev', 'tool_result 必须带 toolCallId');

        const complete = outputs.find(output => output.type === 'complete') as
            | Extract<AgentOutput, { type: 'complete' }>
            | undefined;
        assert.ok(complete?.message?.includes('观影模式建议'), 'complete 应带上全量正文');

        const messages = await store.getMessages(session.id);
        const assistant = messages.find(message => message.role === 'assistant');
        assert.ok(assistant?.content?.includes('观影模式建议'), '落库正文不能为空');
        assert.equal(assistant?.thinking, undefined, '不再落库重复的 thinking');
    } finally {
        cleanup();
        mock.close();
    }
});

test('ask_user 回合发出 waiting_input，正文已先行送达且不依赖 complete', async () => {
    const mock = await startMock([
        res => {
            res.write(contentChunk('我先确认一下你的设备情况。'));
            res.write(toolCallChunk('call_ask', 0, 'ask_user', {
                question: '客厅有电动窗帘吗？',
                options: ['有，可以自动拉', '没有，只能手动'],
            }));
            res.write(finishChunk('tool_calls'));
        },
        res => {
            res.write(contentChunk('未预期的第二步'));
            res.write(finishChunk('stop'));
        },
    ]);
    const { agent, store, session, cleanup } = await setup(mock);

    try {
        const outputs = await drain(agent, '我想搞一个观影模式，你有什么好的建议吗？');

        const waiting = outputs.find(output => output.type === 'waiting_input') as
            | Extract<AgentOutput, { type: 'waiting_input' }>
            | undefined;
        assert.ok(waiting, 'needsUserInput 必须转成 waiting_input 事件');
        assert.equal(waiting.question, '客厅有电动窗帘吗？');
        assert.deepEqual(waiting.options, ['有，可以自动拉', '没有，只能手动']);

        const text = outputs
            .filter((output): output is Extract<AgentOutput, { type: 'text' }> => output.type === 'text')
            .map(output => output.content)
            .join('');
        assert.ok(text.includes('我先确认一下'), '等待用户输入前的正文也必须送达');

        assert.equal(
            outputs.some(output => output.type === 'complete'),
            false,
            '等待输入的回合不发 complete（正文已由 text 事件送达）',
        );

        const messages = await store.getMessages(session.id);
        const assistant = messages.find(message => message.role === 'assistant');
        assert.ok(assistant?.content?.includes('我先确认一下'), '落库正文不能为空');
        assert.equal(assistant?.toolCalls?.length, 1);
    } finally {
        cleanup();
        mock.close();
    }
});
