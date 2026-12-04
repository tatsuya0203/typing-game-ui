"use strict";

const questions = [
  ["今日はいい天気", "きょうはいいてんき"],
  ["一日一歩ずつ", "いちにちいっぽずつ"],
  ["急がば回れ", "いそがばまわれ"],
  ["新しいことに挑戦", "あたらしいことにちょうせん"],
  ["明日の準備をしよう", "あしたのじゅんびをしよう"],
  ["楽しく練習しよう", "たのしくれんしゅうしよう"],
  ["図書館で本を読む", "としょかんでほんをよむ"],
  ["小さな発見", "ちいさなはっけん"],
  ["電車で出かける", "でんしゃででかける"],
  ["写真を撮ろう", "しゃしんをとろう"],
  ["青い空と白い雲", "あおいそらとしろいくも"],
  ["友達と待ち合わせ", "ともだちとまちあわせ"],
  ["おいしいお寿司", "おいしいおすし"],
  ["雨の日の散歩", "あめのひのさんぽ"],
  ["大切なのは続けること", "たいせつなのはつづけること"],
  ["窓を開けて深呼吸", "まどをあけてしんこきゅう"],
  ["音楽を聴く時間", "おんがくをきくじかん"],
  ["週末の予定", "しゅうまつのよてい"],
  ["一緒に頑張ろう", "いっしょにがんばろう"],
  ["自分のペースで進もう", "じぶんのぺーすですすもう"],
];

const ui = Object.fromEntries([...document.querySelectorAll("[id]")].map(el => [el.id, el]));
let phase = "idle";
let session = [];
let index = 0;
let correct = 0;
let mistakes = 0;
let raw = "";
let edges = [];
let startedAt = 0;
let duration = 0;
let ticker;
let countdown;

// WanaKanaの変換結果から入力経路を作り、複数の表記を組み合わせて受け付ける。
const spellings = [];
if (typeof wanakana !== "undefined") {
  const candidates = new Set(["nn", "n'", "xtsu", "ltsu", "xtu", "ltu", "-"]);
  const alphabet = "abcdefghijklmnopqrstuvwxyz";
  for (const vowel of "aiueo") {
    candidates.add(vowel);
    for (const a of alphabet) {
      candidates.add(a + vowel);
      for (const b of alphabet) candidates.add(a + b + vowel);
    }
  }
  for (const roman of candidates) {
    const kana = roman === "nn" ? "ん" : wanakana.toHiragana(roman, { convertLongVowelMark: false });
    if (/^[ぁ-ゖー]+$/.test(kana)) spellings.push({ roman, kana });
  }
}

function buildEdges(reading) {
  return Array.from({ length: reading.length + 1 }, (_, at) => {
    const options = spellings.filter(s => reading.startsWith(s.kana, at));
    if (reading[at] === "ん" || reading[at] === "っ") {
      for (const next of spellings) {
        if (!reading.startsWith(next.kana, at + 1) || !/^[bcdfghjklmpqrstvwxz]/.test(next.roman)) continue;
        const prefix = reading[at] === "ん" ? "n" : next.roman[0];
        options.push({ roman: prefix + next.roman, kana: reading[at] + next.kana });
      }
    }
    if (at === reading.length - 1 && reading[at] === "ん") options.push({ roman: "n", kana: "ん" });
    return options.sort((a, b) => {
      const aStandard = a.roman === wanakana.toRomaji(a.kana);
      const bStandard = b.roman === wanakana.toRomaji(b.kana);
      return Number(bStandard) - Number(aStandard) || b.kana.length - a.kana.length || a.roman.length - b.roman.length;
    });
  });
}

function defaultSuffix(at) {
  if (at === edges.length - 1) return "";
  const choice = edges[at][0];
  if (!choice) throw new Error("対応していない読み仮名です");
  return choice.roman + defaultSuffix(at + choice.kana.length);
}

function matchInput(value) {
  const visited = new Set();
  function visit(at, typed) {
    const key = `${at}:${typed}`;
    if (visited.has(key)) return null;
    visited.add(key);
    if (typed === value.length) return { suffix: defaultSuffix(at), complete: at === edges.length - 1 };
    const rest = value.slice(typed);
    for (const choice of edges[at]) {
      if (rest.startsWith(choice.roman)) {
        const found = visit(at + choice.kana.length, typed + choice.roman.length);
        if (found) return found;
      } else if (choice.roman.startsWith(rest)) {
        return { suffix: choice.roman.slice(rest.length) + defaultSuffix(at + choice.kana.length), complete: false };
      }
    }
    return null;
  }
  return visit(0, 0);
}

const HINT_IDLE = "<kbd>Enter</kbd> キーで開始";
const HINT_RUNNING = "<kbd>Esc</kbd> キーで中止して最初の画面に戻る";
const HINT_FINISHED = "<kbd>Enter</kbd> もう一度練習　／　<kbd>Esc</kbd> 最初の画面に戻る";

// ローマ字入力がかなの何文字目まで進んだかを返す。exactは音節の切れ目で終わっているか。
function progressOf(value) {
  const visited = new Set();
  function visit(at, typed) {
    const key = `${at}:${typed}`;
    if (visited.has(key)) return null;
    visited.add(key);
    if (typed === value.length) return { at, exact: true };
    const rest = value.slice(typed);
    // 音の切れ目で終わる読み方を優先し、なければ入力途中とみなす。
    for (const choice of edges[at]) {
      if (!rest.startsWith(choice.roman)) continue;
      const found = visit(at + choice.kana.length, typed + choice.roman.length);
      if (found) return found;
    }
    if (edges[at].some(choice => choice.roman.startsWith(rest))) return { at, exact: false };
    return null;
  }
  return visit(0, 0) || { at: 0, exact: raw === "" };
}

function feedback(message, error = false) {
  ui.feedback.textContent = message;
  ui.feedback.classList.toggle("error", error);
  document.querySelector(".practice").classList.toggle("error", error);
}

function renderStats() {
  ui.correct.textContent = correct;
  ui.incorrect.textContent = mistakes;
  ui.accuracy.textContent = correct + mistakes ? `${(correct / (correct + mistakes) * 100).toFixed(1)}%` : "—";
  ui.elapsed.textContent = (duration / 1000).toFixed(1);
  ui.speed.textContent = duration >= 1000 ? Math.round(correct / (duration / 60000)) : "—";
}

// 読み仮名のうち入力済みの部分を色付けする。
function renderReading() {
  if (phase !== "running") return;
  const reading = session[index][1];
  const { at } = progressOf(raw);
  const done = document.createElement("span");
  done.className = "done";
  done.textContent = reading.slice(0, at);
  ui.reading.replaceChildren(done, reading.slice(at));
}

function showQuestion() {
  raw = "";
  edges = buildEdges(session[index][1]);
  ui.bunsyou.textContent = session[index][0];
  ui.reading.textContent = session[index][1];
  ui.altype.textContent = "";
  ui.roma.textContent = defaultSuffix(0);
  ui.position.textContent = `${index + 1} / ${session.length}問`;
  renderReading();
  renderNextKey();
}

function finish() {
  phase = "finished";
  duration = performance.now() - startedAt;
  clearInterval(ticker);
  ui.status.textContent = "練習終了";
  ui.bunsyou.textContent = "お疲れさまでした！";
  ui.reading.textContent = ui.altype.textContent = ui.roma.textContent = "";
  ui.startbtn.disabled = false;
  ui.startbtn.innerHTML = "もう一度練習 <kbd>Enter</kbd>";
  ui.keyhint.innerHTML = HINT_FINISHED;
  ui.length.disabled = false;
  renderStats();
  ui.finishtext.textContent = `${session.length}問完了。正確率 ${ui.accuracy.textContent}。`;
  feedback("練習結果が確定しました。");
  renderNextKey();
  ui.startbtn.focus();
}

function start() {
  if (phase === "running" || phase === "countdown") return;
  reset();
  // Fisher-Yatesで重複しない問題順を作る。
  session = [...questions];
  for (let i = session.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [session[i], session[j]] = [session[j], session[i]];
  }
  session = session.slice(0, Number(ui.length.value));
  phase = "countdown";
  ui.startbtn.disabled = true;
  ui.resetbtn.disabled = false;
  ui.length.disabled = true;
  let remaining = 3;
  ui.status.textContent = "まもなく開始";
  ui.keyhint.innerHTML = HINT_RUNNING;
  ui.bunsyou.textContent = String(remaining);
  renderNextKey();
  feedback("ローマ字で入力してください（日本語入力がオンのままでも打てます）。");
  countdown = setInterval(() => {
    remaining--;
    if (remaining > 0) { ui.bunsyou.textContent = String(remaining); return; }
    clearInterval(countdown);
    phase = "running";
    showQuestion();
    ui.status.textContent = "練習中";
    // ボタンにフォーカスが残っているとスペースなどで押されてしまうので外す。
    document.activeElement?.blur();
    feedback("入力待ち");
    startedAt = performance.now();
    ticker = setInterval(() => { duration = performance.now() - startedAt; renderStats(); }, 100);
  }, 1000);
}

function reset() {
  clearInterval(countdown);
  clearInterval(ticker);
  phase = "idle";
  index = correct = mistakes = duration = 0;
  raw = "";
  ui.startbtn.disabled = false;
  ui.startbtn.innerHTML = "スタート <kbd>Enter</kbd>";
  ui.keyhint.innerHTML = HINT_IDLE;
  ui.resetbtn.disabled = true;
  ui.length.disabled = false;
  ui.status.textContent = "開始待ち";
  ui.bunsyou.textContent = "準備ができたらスタート";
  ui.reading.textContent = ui.altype.textContent = ui.roma.textContent = ui.finishtext.textContent = "";
  ui.progress.max = Number(ui.length.value);
  ui.progress.value = 0;
  ui.position.textContent = `0 / ${ui.length.value}問`;
  feedback("待機中");
  renderStats();
  renderNextKey();
}

function acceptCharacter(char) {
  if (phase !== "running") return;
  const next = raw + char.toLowerCase();
  const result = matchInput(next);
  if (!result) {
    mistakes++;
    feedback("ミス：表示されたローマ字を確認してください。", true);
  } else {
    correct++;
    if (advance(next, "正しく入力できています。")) return;
  }
  renderStats();
}

// 正しい入力をrawに反映する。問題がすべて終わったらtrueを返す。
function advance(next, message) {
  raw = next;
  const result = matchInput(raw);
  ui.altype.textContent = raw;
  ui.roma.textContent = result.suffix;
  renderNextKey();
  feedback(message);
  if (result.complete) {
    index++;
    ui.progress.value = index;
    if (index === session.length) { finish(); return true; }
    showQuestion();
    feedback("正解！ 次の問題です。");
  } else renderReading();
  return false;
}

function undo(value) {
  if (!raw.startsWith(value)) return;
  correct -= raw.length - value.length;
  raw = value;
  ui.altype.textContent = raw;
  ui.roma.textContent = matchInput(raw).suffix;
  renderReading();
  renderNextKey();
  feedback("入力を取り消しました。");
  renderStats();
}

// 画面上のキーボード（JIS配列）。[表示する文字, 押したときのキー, 幅]
const KEY_ROWS = [
  [..."1234567890-^", ["BS", "Backspace", 2.5]],
  [["Tab", "", 2.5], ..."qwertyuiop@["],
  [["Caps", "", 1.75], ..."asdfghjkl;:", ["Enter", "Enter", 1.75]],
  [["Shift", "Shift", 2.25], ..."zxcvbnm,./", ["Shift", "Shift", 2.25]],
  [["Space", " ", 6]],
];
// 1つのキーだけでは打てない記号（JIS配列）
const SHIFTED = { "'": "7" };

function buildKeyboard() {
  for (const row of KEY_ROWS) {
    const line = document.createElement("div");
    line.className = "kb-row";
    for (const item of row) {
      const [label, key, width] = typeof item === "string" ? [item.toUpperCase(), item, 1] : item;
      const el = document.createElement("span");
      el.className = "key";
      if (typeof item !== "string") el.classList.add("fn");
      if (key === "f" || key === "j") el.classList.add("home");
      el.dataset.key = key;
      el.style.setProperty("--u", width);
      el.textContent = label;
      line.append(el);
    }
    ui.keyboard.append(line);
  }
}

// 次に押すキーを赤くする。練習前と終了後はEnter、練習中はお手本のローマ字の先頭。
function renderNextKey() {
  let keys = [];
  if (phase === "idle" || phase === "finished") keys = ["Enter"];
  else if (phase === "running" && ui.roma.textContent) {
    const char = ui.roma.textContent[0].toLowerCase();
    keys = SHIFTED[char] ? [SHIFTED[char], "Shift"] : [char];
  }
  for (const el of ui.keyboard.querySelectorAll(".key")) el.classList.toggle("next", keys.includes(el.dataset.key));
}

// キーボードを表示するかどうかもブラウザに保存する。
const KEYBOARD_KEY = "typing-game-hide-keyboard";
function setKeyboardVisible(visible) {
  ui.keyboard.hidden = !visible;
  ui.keyboardbtn.setAttribute("aria-pressed", String(visible));
  ui.keyboardbtn.textContent = visible ? "キーボード表示中" : "キーボード非表示";
  try { visible ? localStorage.removeItem(KEYBOARD_KEY) : localStorage.setItem(KEYBOARD_KEY, "1"); } catch {}
}
buildKeyboard();
let keyboardHidden = false;
try { keyboardHidden = localStorage.getItem(KEYBOARD_KEY) === "1"; } catch {}
setKeyboardVisible(!keyboardHidden);
ui.keyboardbtn.addEventListener("click", () => {
  setKeyboardVisible(ui.keyboard.hidden);
  ui.keyboardbtn.blur();
});

// 説明画面を飛ばすかどうかはブラウザに保存する（保存できない環境では毎回表示する）。
const SKIP_KEY = "typing-game-skip-onboarding";
function loadSkip() {
  try { return localStorage.getItem(SKIP_KEY) === "1"; } catch { return false; }
}
function saveSkip(skip) {
  try { skip ? localStorage.setItem(SKIP_KEY, "1") : localStorage.removeItem(SKIP_KEY); } catch {}
}
function renderSkipButton() {
  ui.skipbtn.textContent = loadSkip() ? "次回から表示する" : "次回から表示しない";
}

// 説明画面とスタート画面を切り替える。
function showOnboarding() {
  reset();
  renderSkipButton();
  document.body.classList.add("onboarding-view");
  ui.game.hidden = true;
  ui.onboarding.hidden = false;
  ui.onboardingbtn.focus();
}

function closeOnboarding() {
  document.body.classList.remove("onboarding-view");
  ui.onboarding.hidden = true;
  ui.game.hidden = false;
  ui.startbtn.focus();
}

ui.skipbtn.addEventListener("click", () => {
  if (loadSkip()) {
    // 「遊び方」から開いたときは、また毎回表示する設定に戻せる。
    saveSkip(false);
    renderSkipButton();
    ui.onboardingbtn.focus();
  } else {
    saveSkip(true);
    closeOnboarding();
  }
});
ui.onboardingbtn.addEventListener("click", closeOnboarding);
ui.helpbtn.addEventListener("click", showOnboarding);
ui.startbtn.addEventListener("click", start);
ui.resetbtn.addEventListener("click", () => { reset(); ui.startbtn.focus(); });
ui.backgroundbtn.addEventListener("click", () => {
  document.body.style.backgroundImage = document.body.style.backgroundImage ? "" : 'url("susi.jpg")';
  ui.backgroundbtn.blur();
});
ui.length.addEventListener("change", reset);
// 入力欄は使わず、ページ全体でキーを受け付ける（IMEの変換や予測候補が出ないようにするため）。
document.addEventListener("keydown", event => {
  if (event.isComposing || event.keyCode === 229 || event.ctrlKey || event.metaKey || event.altKey) return;
  // 説明画面ではEnterでスタート画面へ進むだけにする（同じEnterでゲームが始まらないようにここで止める）。
  if (!ui.onboarding.hidden) {
    // 「次回から表示しない」ボタンにフォーカスがあるときは、そのボタンの操作に任せる。
    if (event.key === "Enter" && event.target !== ui.skipbtn) {
      event.preventDefault();
      if (!event.repeat) closeOnboarding();
    }
    return;
  }
  if (event.key === "Escape" && phase !== "idle") {
    event.preventDefault();
    reset();
    ui.startbtn.focus();
    return;
  }
  if (phase === "idle" || phase === "finished") {
    // 問題数の選択やほかのボタンを操作中のEnterは、その操作に任せる。
    const onOtherControl = event.target.closest?.("select, button") && event.target !== ui.startbtn;
    // 説明画面でEnterを押しっぱなしにしたときに、そのまま始まらないよう長押しは無視する。
    if (event.key === "Enter" && !event.repeat && !onOtherControl && !ui.startbtn.disabled) {
      event.preventDefault();
      start();
    }
    return;
  }
  if (phase !== "running" || event.key === "Tab") return;
  if (event.key === "Backspace") {
    event.preventDefault();
    if (raw) undo(raw.slice(0, -1));
  } else if (event.key.length === 1) {
    event.preventDefault();
    if (/^[a-z'-]$/i.test(event.key)) acceptCharacter(event.key);
    else if (event.key !== " ") feedback("ローマ字（英字）で入力してください。", true);
  }
});

if (loadSkip()) closeOnboarding();
else showOnboarding();
if (!spellings.length) {
  ui.startbtn.disabled = true;
  feedback("入力判定を読み込めませんでした。ページを開き直してください。", true);
}
