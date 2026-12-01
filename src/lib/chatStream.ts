/**
 * 一轮对话的流式状态机
 *
 * 从 Chat 组件里抽出来，一是为了可单测，二是为了让「正文」不再依赖流末尾那一条
 * complete 事件：正文由 text 增量累积而成，complete 只负责用服务端全量文本定稿。
 */

export interface StreamToolCall {
    toolCallId?: string;
    tool: string;
    args?: any;
    result?: any;
    success: boolean;
}

export interface WaitingInput {
    question: string;
    options: string[];
}

export interface TurnState {
    /** 正文：唯一会被渲染进回答气泡的内容 */
    answer: string;
    /** 旧服务端把正文伪装成 thinking 下发，这里留一份用于历史回放 */
    thinking: string;
    toolCalls: StreamToolCall[];
    waiting: WaitingInput | null;
    error: string | null;
    finished: boolean;
}

export function createTurnState(): TurnState {
    return {answer: '', thinking: '', toolCalls: [], waiting: null, error: null, finished: false};
}

// ==================== 事件应用 ====================

function asString(value: unknown): string | undefined {
    return typeof value === 'string' ? value : undefined;
}

function asStringArray(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function findLastIndex<T>(items: T[], predicate: (item: T) => boolean): number {
    for (let i = items.length - 1; i >= 0; i--) {
        if (predicate(items[i])) return i;
    }
    return -1;
}

export function applyAgentEvent(state: TurnState, event: unknown): TurnState {
    if (!event || typeof event !== 'object') return state;
    const e = event as Record<string, unknown>;

    switch (e.type) {
        case 'text': {
            const delta = asString(e.content);
            if (!delta) return state;
            return {...state, answer: state.answer + delta};
        }

        case 'thinking': {
            // 旧服务端（以及 PWA 缓存导致的版本错配）把正文也发成 thinking：
            // 两条路都收，正文才不会又变成「没有文字」
            const delta = asString(e.content);
            if (!delta) return state;
            return {...state, thinking: state.thinking + delta, answer: state.answer + delta};
        }

        case 'tool_start': {
            const call: StreamToolCall = {
                toolCallId: asString(e.toolCallId),
                tool: asString(e.tool) || '',
                args: e.args,
                success: false,
            };
            return {...state, toolCalls: [...state.toolCalls, call]};
        }

        case 'tool_result': {
            const toolCallId = asString(e.toolCallId);
            const toolCalls = [...state.toolCalls];
            // 并行调用时结果可能乱序返回，必须按 id 配对；id 对不上才退化到「最后一条未回填的」
            let index = toolCallId
                ? findLastIndex(toolCalls, tc => tc.toolCallId === toolCallId)
                : -1;
            if (index < 0) index = findLastIndex(toolCalls, tc => tc.result === undefined);

            const result = e.result as any;
            const filled: StreamToolCall = {
                toolCallId: toolCallId ?? toolCalls[index]?.toolCallId,
                tool: asString(e.tool) || toolCalls[index]?.tool || '',
                args: toolCalls[index]?.args ?? e.args,
                result: e.result,
                success: result?.success !== false,
            };

            // tool_start 丢了也要留下标签，不能因为配对失败就把它藏起来
            if (index < 0) return {...state, toolCalls: [...toolCalls, filled]};
            toolCalls[index] = filled;
            return {...state, toolCalls};
        }

        case 'complete': {
            // 空 message 说明服务端没带上正文（例如正文已被 text 增量送完），保留累积值
            const message = asString(e.message) || '';
            return {...state, answer: message || state.answer, finished: true};
        }

        case 'waiting_input': {
            return {
                ...state,
                waiting: {
                    question: asString(e.question) || '',
                    options: asStringArray(e.options),
                },
                finished: true,
            };
        }

        case 'error': {
            return {...state, error: asString(e.error) || '未知错误', finished: true};
        }

        default:
            return state;
    }
}
