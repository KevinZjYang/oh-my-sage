import assert from 'node:assert/strict';
import test from 'node:test';
import { applyAgentEvent, createTurnState, type TurnState } from '../../src/lib/chatStream';
import { createSseParser } from '../../src/lib/sse';

/**
 * 回合状态机回归：
 * 正文来自 text 增量，complete 只负责定稿——丢掉流末尾那条事件不等于「回答没有文字」。
 */

function run(events: unknown[]): TurnState {
    return events.reduce<TurnState>(applyAgentEvent, createTurnState());
}

const LONG_ANSWER = [
    '观影模式建议：',
    '1. 客厅主灯调到 20%，色温 2700K；',
    '2. 电动窗帘拉到 30%；',
    '3. 投影仪上电，功放切到 HDMI 2。',
].join('\n');

test('正文由 text 增量累积', () => {
    const turn = run([
        { type: 'text', content: '观影' },
        { type: 'text', content: '模式' },
    ]);

    assert.equal(turn.answer, '观影模式');
    assert.equal(turn.finished, false);
});

test('complete 用服务端全量文本覆盖累积值', () => {
    const turn = run([
        { type: 'text', content: '先说一半' },
        { type: 'complete', message: '先说一半，再补另一半。' },
    ]);

    assert.equal(turn.answer, '先说一半，再补另一半。');
    assert.equal(turn.finished, true);
});

test('complete 没有带文本时保留已累积正文', () => {
    const turn = run([
        { type: 'text', content: LONG_ANSWER },
        { type: 'complete', message: '' },
    ]);

    assert.equal(turn.answer, LONG_ANSWER, '空 message 不能把正文抹掉');
});

test('旧服务端的 thinking 事件仍会计入正文', () => {
    const turn = run([
        { type: 'thinking', content: '观影模式' },
        { type: 'complete', message: '观影模式，建议如下。' },
    ]);

    assert.equal(turn.thinking, '观影模式');
    assert.equal(turn.answer, '观影模式，建议如下。', 'complete 覆盖，不重复拼接');
});

test('并行工具结果乱序返回时按 toolCallId 配对', () => {
    const turn = run([
        { type: 'tool_start', toolCallId: 'call_A', tool: 'get_devices', args: {} },
        { type: 'tool_start', toolCallId: 'call_B', tool: 'get_graphs', args: {} },
        { type: 'tool_result', toolCallId: 'call_B', tool: 'get_graphs', result: { success: true, data: [] } },
        { type: 'tool_result', toolCallId: 'call_A', tool: 'get_devices', result: { success: false, error: 'boom' } },
    ]);

    const byId = new Map(turn.toolCalls.map(call => [call.toolCallId, call]));
    assert.equal(byId.get('call_A')?.result?.error, 'boom');
    assert.equal(byId.get('call_A')?.success, false);
    assert.equal(byId.get('call_B')?.success, true);
});

test('tool_start 丢了也要留下标签', () => {
    const turn = run([
        { type: 'tool_result', toolCallId: 'call_lost', tool: 'get_graph', result: { success: true } },
    ]);

    assert.equal(turn.toolCalls.length, 1);
    assert.equal(turn.toolCalls[0].tool, 'get_graph');
    assert.equal(turn.toolCalls[0].success, true);
});

test('waiting_input 选项为空仍保留问题', () => {
    const turn = run([{ type: 'waiting_input', question: '你的客厅有窗帘吗？', options: [] }]);

    assert.deepEqual(turn.waiting, { question: '你的客厅有窗帘吗？', options: [] });
    assert.equal(turn.finished, true);
});

test('error 事件记录错误并结束回合', () => {
    const turn = run([{ type: 'text', content: '好的' }, { type: 'error', error: '网关断线' }]);

    assert.equal(turn.error, '网关断线');
    assert.equal(turn.finished, true);
    assert.equal(turn.answer, '好的', '已出的正文不因错误丢失');
});

test('未知事件类型被忽略，不打断本轮', () => {
    const turn = run([{ type: 'text', content: '正文' }, { type: 'future_event', content: '???' }]);

    assert.equal(turn.answer, '正文');
});

/**
 * 端到端：把一轮对话按路由的 `data: ...\n\n` 包装成字节流，
 * 用与事件边界错位的步长切分，正文必须逐字还原。
 */
test('极端切分下正文、标签与待选项都能还原', () => {
    const events = [
        { type: 'text', content: '我先看一下你的设备。' },
        { type: 'tool_start', toolCallId: 'call_1', tool: 'get_devices', args: {} },
        { type: 'tool_result', toolCallId: 'call_1', tool: 'get_devices', result: { success: true } },
        { type: 'text', content: LONG_ANSWER },
        { type: 'waiting_input', question: '选一个方案？', options: ['方案一', '方案二'] },
    ];
    const stream = events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('') + 'data: [DONE]\n\n';
    const bytes = new TextEncoder().encode(stream);

    const parser = createSseParser();
    let turn = createTurnState();
    const feed = (payloads: string[]) => {
        for (const payload of payloads) {
            if (payload === '[DONE]') continue;
            turn = applyAgentEvent(turn, JSON.parse(payload));
        }
    };

    for (let offset = 0; offset < bytes.length; offset += 97) {
        feed(parser.push(bytes.slice(offset, offset + 97)));
    }
    feed(parser.flush());

    assert.equal(turn.answer, '我先看一下你的设备。' + LONG_ANSWER);
    assert.equal(turn.toolCalls.length, 1);
    assert.equal(turn.toolCalls[0].success, true);
    assert.deepEqual(turn.waiting, { question: '选一个方案？', options: ['方案一', '方案二'] });
});

test('末尾 complete 事件整条丢失时正文仍在（本次故障的核心场景）', () => {
    const events = [
        { type: 'text', content: LONG_ANSWER },
        { type: 'tool_start', toolCallId: 'call_1', tool: 'ask_user', args: {} },
        { type: 'tool_result', toolCallId: 'call_1', tool: 'ask_user', result: { success: true, needsUserInput: true } },
    ];
    const stream = events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('');
    const bytes = new TextEncoder().encode(stream);

    const parser = createSseParser();
    let turn = createTurnState();
    for (let offset = 0; offset < bytes.length; offset += 61) {
        for (const payload of parser.push(bytes.slice(offset, offset + 61))) {
            turn = applyAgentEvent(turn, JSON.parse(payload));
        }
    }

    assert.equal(turn.answer, LONG_ANSWER, '丢 complete 不该等于没有正文');
});
