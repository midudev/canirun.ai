import { describe, expect, test } from "bun:test";
import { ChatInput, visibleInputValue } from "../src/chat-input";
import { renderChatFrame, type ChatScreenModel } from "../src/chat-screen";
import { displayWidth, plainText, wrapAnsi } from "../src/terminal";

describe("terminal editing", () => {
  test("edits Unicode text at the caret and restores a draft after browsing history", () => {
    const input = new ChatInput(["first", "second"]);
    input.edit("a👋🏽b");
    input.edit("\x1b[D");
    input.edit("\x7f");
    expect(input.value).toBe("ab");
    input.edit("日");
    expect(input.value).toBe("a日b");
    input.edit("\x1b[3~");
    expect(input.value).toBe("a日");
    input.edit("\x1b[A");
    expect(input.value).toBe("second");
    input.edit("\x1b[B");
    expect(input.value).toBe("a日");
    input.edit("\x01");
    input.edit("\x0b");
    expect(input.value).toBe("");
  });

  test("treats a multiline paste as text and strips terminal control bytes", () => {
    const input = new ChatInput([]);
    input.edit("one\r\ntwo\x1b[2J\x07", true);
    expect(input.value).toBe("one\ntwo[2J");
    expect(visibleInputValue(input.value, 40).text).toBe("one↵two[2J");
    expect(plainText("\x1b]52;x\x07")).not.toContain("\x1b");
  });

  test("keeps the cursor in view inside long lines without splitting surrogate pairs", () => {
    const text = "a".repeat(8192) + "🙂hello";
    const end = visibleInputValue(text, 12);
    expect(end.text).toEndWith("hello");
    expect(end.cursorCol).toBeLessThanOrEqual(12);
    expect(end.text).not.toContain("�");
    expect(visibleInputValue(text, 12, 3).cursorCol).toBe(6);
    expect(visibleInputValue("1234567890abcdef", 12, 10).text).toBe("567890abc");
    expect(wrapAnsi("a🙂b", 2)).toEqual(["a", "🙂", "b"]);
  });

  test("the transcript scrolls and reflows without rendering control sequences", () => {
    const model: ChatScreenModel = {
      turns: Array.from({ length: 60 }, (_, i) => ({ role: "user", text: "message " + i + "\x1b[2J" })),
      live: null, input: "", modelName: "chat", showThinking: false,
    };
    const recent = renderChatFrame(model, 31, 14);
    expect(recent).toContain("message 59");
    expect(recent).not.toContain("\x1b[2J");
    expect(renderChatFrame({ ...model, scroll: 12 }, 31, 14)).not.toContain("message 59");
    const narrow = renderChatFrame(model, 25, 10).slice(3).split("\n");
    expect(narrow).toHaveLength(10);
    for (const line of narrow) expect(displayWidth(line)).toBeLessThanOrEqual(25);
  });
});
