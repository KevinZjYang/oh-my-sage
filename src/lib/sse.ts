/**
 * SSE 增量解析
 *
 * 网络 chunk 的边界与事件边界无关：一条 `data: {...}` 可能被 TCP 分片从中间切开，
 * 一个 chunk 里也可能挤着多条事件。任何按 chunk 直接 `split('\n')` 再解析的做法，
 * 遇到被切断的那条就会整条丢掉，所以必须自己带缓冲。
 */

export interface SseParser {
    /** 喂入一个字节块，返回本次凑齐的事件载荷（按到达顺序；可能为空数组） */
    push(chunk: Uint8Array): string[];
    /** 流结束：冲掉解码器残留，并把缓冲里剩下的内容当作最后一个事件处理 */
    flush(): string[];
}

// ==================== 事件拆分 ====================

/** 事件分隔：空行。兼容 CRLF 与 LF。 */
const EVENT_SEPARATOR = /\r?\n\r?\n/;

function extractData(block: string): string | null {
    const lines: string[] = [];
    for (const rawLine of block.split('\n')) {
        const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
        // event: / id: / retry: 与以 ':' 开头的注释行对本项目无用
        if (!line.startsWith('data:')) continue;
        const value = line.slice(5);
        lines.push(value.startsWith(' ') ? value.slice(1) : value);
    }
    return lines.length > 0 ? lines.join('\n') : null;
}

export function createSseParser(): SseParser {
    // stream: true 才能让跨 chunk 的多字节字符在解码器里拼接，而不是变成替换字符
    const decoder = new TextDecoder();
    let buffer = '';

    const drain = (): string[] => {
        const payloads: string[] = [];
        for (;;) {
            const match = EVENT_SEPARATOR.exec(buffer);
            if (!match) break;
            const payload = extractData(buffer.slice(0, match.index));
            buffer = buffer.slice(match.index + match[0].length);
            if (payload !== null) payloads.push(payload);
        }
        return payloads;
    };

    return {
        push(chunk: Uint8Array): string[] {
            buffer += decoder.decode(chunk, {stream: true});
            return drain();
        },
        flush(): string[] {
            buffer += decoder.decode();
            const payloads = drain();
            const payload = extractData(buffer);
            buffer = '';
            if (payload !== null) payloads.push(payload);
            return payloads;
        },
    };
}
