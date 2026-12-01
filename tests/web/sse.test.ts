import assert from 'node:assert/strict';
import test from 'node:test';
import { createSseParser } from '../../src/lib/sse';

/**
 * SSE 增量解析回归：
 * 网络 chunk 边界与事件边界无关，被切断的事件必须等下一个 chunk 拼回来，
 * 不能像旧实现那样整条丢掉（正文的 complete、末尾的 waiting_input 都栽在这上面）。
 */

const encoder = new TextEncoder();

function frame(payload: string): string {
    return `data: ${payload}\n\n`;
}

test('单块内的完整事件正常解析', () => {
    const parser = createSseParser();
    assert.deepEqual(parser.push(encoder.encode(frame('{"type":"text","content":"你好"}'))), [
        '{"type":"text","content":"你好"}',
    ]);
});

test('事件被切成两半仍能还原', () => {
    const payload = '{"type":"complete","message":"一整段正文"}';
    const bytes = encoder.encode(frame(payload));
    const parser = createSseParser();

    const first = parser.push(bytes.slice(0, 18));
    const second = parser.push(bytes.slice(18));

    assert.deepEqual(first, [], '前半段不该产出事件');
    assert.deepEqual(second, [payload]);
});

test('中文被切在多字节中间不产生乱码', () => {
    const payload = '{"type":"text","content":"观影模式建议：先把客厅灯调到 20%"}';
    const bytes = encoder.encode(frame(payload));
    const parser = createSseParser();

    const payloads: string[] = [];
    // 步长 3 与字符宽度无关，必然切在汉字（3 字节）中间
    for (let offset = 0; offset < bytes.length; offset += 3) {
        payloads.push(...parser.push(bytes.slice(offset, offset + 3)));
    }
    payloads.push(...parser.flush());

    assert.deepEqual(payloads, [payload]);
    assert.equal(payloads[0].includes('\uFFFD'), false, '不得出现替换字符');
});

test('一个 chunk 里多条事件加前后残片，顺序不变', () => {
    const parser = createSseParser();
    const payloads: string[] = [];

    payloads.push(...parser.push(encoder.encode('data: {"a":1}\n\ndata: {"b":2}\n\ndata: {"c"')));
    payloads.push(...parser.push(encoder.encode(':3}\n\n')));

    assert.deepEqual(payloads, ['{"a":1}', '{"b":2}', '{"c":3}']);
});

test('注释行与空块不产出载荷，[DONE] 原样交给调用方', () => {
    const parser = createSseParser();
    const payloads = parser.push(encoder.encode(': keep-alive\n\ndata: {"a":1}\n\ndata: [DONE]\n\n'));

    assert.deepEqual(payloads, ['{"a":1}', '[DONE]']);
});

test('支持 CRLF 分隔', () => {
    const parser = createSseParser();
    assert.deepEqual(parser.push(encoder.encode('data: {"a":1}\r\n\r\ndata: {"b":2}\r\n\r\n')), [
        '{"a":1}',
        '{"b":2}',
    ]);
});

test('flush 冲掉最后一个不带空行的事件', () => {
    const parser = createSseParser();

    assert.deepEqual(parser.push(encoder.encode('data: {"a":1}')), []);
    assert.deepEqual(parser.flush(), ['{"a":1}']);
});
