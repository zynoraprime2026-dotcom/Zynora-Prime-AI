import test from "node:test";
import assert from "node:assert/strict";
import { buildSystemPrompt } from "./api.js";

test("automatic language mode follows the person's latest substantive message", () => {
  const prompt = buildSystemPrompt("", false, "auto");
  assert.match(prompt, /Detect the language of the person's latest substantive message/);
  assert.match(prompt, /Do not announce language detection or list languages you support/);
});

test("a selected reply language is respected without translating code or names unnecessarily", () => {
  const prompt = buildSystemPrompt("", false, "French");
  assert.match(prompt, /Respond in French by default/);
  assert.match(prompt, /Preserve original-language names, quotations, code, and technical terms/);
  assert.doesNotMatch(prompt, /Detect the language of the person's latest substantive message/);
});

test("the assistant prompt sets truthful capability and source expectations", () => {
  const prompt = buildSystemPrompt("", false, "auto");
  assert.match(prompt, /Never claim to have opened a file, tested code, browsed the web/);
  assert.match(prompt, /Never invent facts, citations, quotations, links, statistics, or sources/);
  assert.match(prompt, /distinguish proposed, implemented, and verified work/);
});

test("profile name and data saver preferences remain independent prompt additions", () => {
  const prompt = buildSystemPrompt("Amina", true, "auto");
  assert.match(prompt, /person's name is Amina/);
  assert.match(prompt, /using Data Saver mode/);
});

test("Islamic answers require careful sourcing, humility, and scholarly boundaries", () => {
  const prompt = buildSystemPrompt("", false, "auto");
  assert.match(prompt, /never invent verses, Hadith wording, collection references/);
  assert.match(prompt, /Distinguish the wording of a primary text from translation, explanation, and scholarly interpretation/);
  assert.match(prompt, /do not turn a disputed matter into a claim of consensus/);
  assert.match(prompt, /Do not issue personal fatwas or present yourself as a scholar/);
  assert.match(prompt, /unless that review has actually occurred/);
});
