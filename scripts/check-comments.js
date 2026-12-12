const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { attributeSkips, skipReason } = require("./check-token-size.js");

const root = path.resolve(__dirname, "..");
const baselineFile = "scripts/comment-baseline.json";
const exemptDirectory = /(^|\/)(__fixtures__|fixtures?|migrations?)\//;
const directive = /^(?:eslint(?:-env|-disable(?:-next-line|-line)?|-enable)?\b|@ts-(?:expect-error|ignore|check|nocheck)\b|nolint\b|#?pragma\b|shellcheck\b|prettier-ignore\b|ADR-\d{4}\s*$)/;
const licenceHeader = /^(?:@license\b|@preserve\b|SPDX-(?:License-Identifier|FileCopyrightText):|Copyright\b|!)/i;
const expressionPrefix = /^(?:[=,:;!?~&|%^*+<>{([/-]|=>|return|throw|case|yield|await|typeof|void|delete|in|of|instanceof|else|do)$/;
const controlKeyword = /^(?:if|while|for|with|switch|catch)$/;

function countComments(source, extension) {
  let count = 0;
  let headerEnd = source.startsWith("#!") ? source.indexOf("\n") + 1 : 0;

  function record(comment, start) {
    if (start === 0 && comment.startsWith("#!")) return;
    const body = comment
      .replace(/^(?:<!--|\/\*+|\/\/|#)/, "")
      .replace(/(?:-->|\*\/)$/, "")
      .trim()
      .replace(/^\*\s*/, "");
    const inHeader = !source.slice(headerEnd, start).trim();
    if (inHeader) headerEnd = start + comment.length;
    if (directive.test(body) || (inHeader && licenceHeader.test(body))) return;
    count += 1;
  }

  function script(start) {
    const token = /\s+|#![^\r\n]*|\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|[\w$]+|=>|\+\+|--|./sy;
    const pattern = /\/(?:\\[^\r\n]|\[(?:\\[^\r\n]|[^\]\\\r\n])*\]|[^/\\[\r\n])+\/[a-z]*/iy;
    let previous = "";
    let regexAllowed = true;
    let braces = 0;
    const parentheses = [];

    while (start < source.length) {
      token.lastIndex = start;
      const [value] = token.exec(source);
      const end = token.lastIndex;
      if (value.startsWith("//") || value.startsWith("/*") || (start === 0 && value.startsWith("#!"))) {
        record(value, start);
        start = end;
        continue;
      }
      if (value === "`") {
        start = template(end);
        previous = value;
        regexAllowed = false;
        continue;
      } else if (value === "/" && regexAllowed) {
        pattern.lastIndex = start;
        if (pattern.test(source)) {
          start = pattern.lastIndex;
          previous = "/";
          regexAllowed = false;
          continue;
        }
      }

      if (value === "}" && braces === 0) return end;
      if (value === "{") braces += 1;
      if (value === "}") braces -= 1;
      if (value === "(") parentheses.push(controlKeyword.test(previous));
      if (!/^\s/.test(value)) {
        regexAllowed = value === ")" ? Boolean(parentheses.pop()) : expressionPrefix.test(value);
        previous = value;
      }
      start = end;
    }
    return start;
  }

  function template(start) {
    while (start < source.length) {
      if (source[start] === "`") return start + 1;
      if (source[start] === "\\") {
        start += 2;
      } else if (source.startsWith("${", start)) {
        start = script(start + 2);
      } else {
        start += 1;
      }
    }
    return start;
  }

  if (extension === ".html") {
    const tag = /<!--[\s\S]*?-->|<(script|style)\b(?:[^>"']|"[^"]*"|'[^']*')*>([\s\S]*?)<\/\1\s*>|<(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
    for (const match of source.matchAll(tag)) {
      if (match[1]) {
        count += countComments(match[2], match[1].toLowerCase() === "style" ? ".css" : ".js");
      } else if (match[0].startsWith("<!--")) {
        record(match[0], match.index);
      }
    }
  } else if ([".js", ".cjs", ".mjs"].includes(extension)) {
    script(0);
  } else {
    const tokens = {
      ".css": /\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/g,
      ".yml": /(^|[ \t])(#[^\r\n]*)|"(?:\\[\s\S]|[^"\\])*"|'(?:''|[^'])*'/gm,
      ".yaml": /(^|[ \t])(#[^\r\n]*)|"(?:\\[\s\S]|[^"\\])*"|'(?:''|[^'])*'/gm,
      ".sh": /(^|[ \t;|&])(#[^\r\n]*)|\\[\s\S]|"(?:\\[\s\S]|[^"\\])*"|'[^']*'/gm,
    };
    for (const match of source.matchAll(tokens[extension])) {
      const comment = match[2] ?? match[0];
      if (/^(?:\/\*|<!--|#)/.test(comment)) {
        record(comment, match.index + (match[1]?.length ?? 0));
      }
    }
  }
  return count;
}

const files = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" })
  .split("\0")
  .filter(Boolean);
const skipped = attributeSkips(files, false);
const counts = {};
for (const file of files) {
  if (skipped.has(file) || exemptDirectory.test(file)) continue;
  const extension = file.startsWith(".githooks/") ? ".sh" : path.extname(file);
  if (![".js", ".cjs", ".mjs", ".css", ".html", ".yml", ".yaml", ".sh"].includes(extension)) continue;
  const fullPath = path.join(root, file);
  if (!fs.existsSync(fullPath) || !fs.lstatSync(fullPath).isFile()) continue;
  const content = fs.readFileSync(fullPath);
  if (skipReason(file, content.subarray(0, 8000))) continue;
  const count = countComments(content.toString("utf8"), extension);
  if (count > 0) counts[file] = count;
}

if (process.argv.includes("--print")) {
  console.log(JSON.stringify(counts, null, 2));
} else {
  const baseline = JSON.parse(fs.readFileSync(path.join(root, baselineFile), "utf8"));
  for (const file of new Set([...Object.keys(baseline), ...Object.keys(counts)])) {
    const expected = Object.hasOwn(baseline, file) ? baseline[file] : undefined;
    const actual = Object.hasOwn(counts, file) ? counts[file] : undefined;
    if (expected === actual) continue;
    console.error(`${file}: ${actual ?? 0} comments, baseline ${expected ?? 0}`);
    process.exitCode = 1;
  }
  if (process.exitCode) {
    console.error(`Remove redundant comments or update ${baselineFile}. Run node scripts/check-comments.js --print to see exact counts.`);
  } else {
    console.log("Comment counts match the baseline");
  }
}
