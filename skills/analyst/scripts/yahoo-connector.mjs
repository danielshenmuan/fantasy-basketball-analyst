#!/usr/bin/env node

// src/yahoo/server.ts
import { createInterface } from "node:readline";

// src/lineup.ts
var NON_LINEUP = new Set(["BN", "BENCH", "IL", "ILP", "IR", "NA"]);
var KNOWN = new Set(["PG", "SG", "G", "SF", "PF", "F", "C", "UTIL"]);

// src/nicknames.ts
var NICKNAMES = {
  jjj: ["Jaren Jackson Jr."],
  sga: ["Shai Gilgeous-Alexander"],
  kat: ["Karl-Anthony Towns"],
  ad: ["Anthony Davis"],
  pg13: ["Paul George"],
  cp3: ["Chris Paul"],
  mpj: ["Michael Porter Jr."],
  og: ["OG Anunoby"],
  kcp: ["Kentavious Caldwell-Pope"],
  tjd: ["Trayce Jackson-Davis"],
  kpj: ["Kevin Porter Jr."],
  kd: ["Kevin Durant"],
  lbj: ["LeBron James"],
  dlo: ["D'Angelo Russell"],
  fvv: ["Fred VanVleet"],
  wcj: ["Wendell Carter Jr."],
  jb: ["Jalen Brunson", "Jaylen Brown"],
  melo: ["LaMelo Ball", "Carmelo Anthony"],
  bron: ["LeBron James"],
  "king james": ["LeBron James"],
  steph: ["Stephen Curry"],
  "chef curry": ["Stephen Curry"],
  shai: ["Shai Gilgeous-Alexander"],
  dame: ["Damian Lillard"],
  "dame time": ["Damian Lillard"],
  "the brow": ["Anthony Davis"],
  joker: ["Nikola Jokic"],
  giannis: ["Giannis Antetokounmpo"],
  "greek freak": ["Giannis Antetokounmpo"],
  luka: ["Luka Doncic"],
  wemby: ["Victor Wembanyama"],
  ant: ["Anthony Edwards"],
  "ant man": ["Anthony Edwards"],
  spida: ["Donovan Mitchell"],
  book: ["Devin Booker"],
  trae: ["Trae Young"],
  zion: ["Zion Williamson"],
  bam: ["Bam Adebayo"],
  jrue: ["Jrue Holiday"],
  jamo: ["Jamal Murray"],
  hali: ["Tyrese Haliburton"],
  dray: ["Draymond Green"],
  wiggs: ["Andrew Wiggins"],
  "jimmy buckets": ["Jimmy Butler", "Jimmy Butler III"],
  sabonis: ["Domantas Sabonis"],
  domas: ["Domantas Sabonis"],
  bones: ["Bones Hyland", "Nah'Shon Hyland"]
};

// src/snapshot.ts
var SUFFIXES = new Set(["jr", "sr", "ii", "iii", "iv", "v"]);
function nameTokens(s) {
  const t = s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[.'’,]/g, "").replace(/[-_]/g, " ").split(/\s+/).filter(Boolean);
  return t.filter((x, i) => !(SUFFIXES.has(x) && i > 0));
}
var POSITIONS = new Set(["PG", "SG", "SF", "PF", "C", "G", "F", "GF", "FC", "UTIL", "UT"]);
var NICK_KEYS = new Map(Object.entries(NICKNAMES).map(([k, v]) => [nameTokens(k).join(" "), v]));

// src/matchup.ts
var LUCK_CORRELATION = [
  [1, 0.29, 0.2, 0.1, 0.11, 0.63, 0.14],
  [0.29, 1, 0.24, 0.1, 0.17, 0.11, 0.18],
  [0.2, 0.24, 1, 0.08, 0.1, 0.12, 0.1],
  [0.1, 0.1, 0.08, 1, 0.07, 0.03, 0.1],
  [0.11, 0.17, 0.1, 0.07, 1, 0.05, 0.02],
  [0.63, 0.11, 0.12, 0.03, 0.05, 1, 0.08],
  [0.14, 0.18, 0.1, 0.1, 0.02, 0.08, 1]
];
function cholesky(m) {
  const n = m.length;
  const L = Array.from({ length: n }, () => Array(n).fill(0));
  for (let i = 0;i < n; i++)
    for (let j = 0;j <= i; j++) {
      let s = m[i][j];
      for (let k = 0;k < j; k++)
        s -= L[i][k] * L[j][k];
      if (i === j) {
        if (s <= 0)
          throw new Error("LUCK_CORRELATION is not positive definite");
        L[i][j] = Math.sqrt(s);
      } else
        L[i][j] = s / L[j][j];
    }
  return L;
}
var LUCK_L = cholesky(LUCK_CORRELATION);
var draftCache = new WeakMap;

// src/lucktable.ts
var LUCK_STATS = ["minutes", "fgm", "fga", "ftm", "fta", "fg3m", "fg3a", "oreb", "dreb", "ast", "stl", "blk", "turnovers", "pf"];
var BASE_LUCK_CORRELATION = [
  [1, 0.514, 0.622, 0.25, 0.259, 0.325, 0.459, 0.251, 0.47, 0.354, 0.202, 0.19, 0.255, 0.196],
  [0.514, 1, 0.791, 0.199, 0.204, 0.552, 0.458, 0.2, 0.245, 0.211, 0.105, 0.112, 0.103, 0.065],
  [0.622, 0.791, 1, 0.236, 0.239, 0.417, 0.648, 0.283, 0.306, 0.232, 0.155, 0.13, 0.167, 0.062],
  [0.25, 0.199, 0.236, 1, 0.951, 0.044, 0.121, 0.091, 0.106, 0.062, 0.033, 0.045, 0.145, 0.219],
  [0.259, 0.204, 0.239, 0.951, 1, 0.038, 0.113, 0.103, 0.124, 0.043, 0.037, 0.042, 0.155, 0.219],
  [0.325, 0.552, 0.417, 0.044, 0.038, 1, 0.717, 0.02, 0.121, 0.116, 0.028, 0.048, 0.08, 0.044],
  [0.459, 0.458, 0.648, 0.121, 0.113, 0.717, 1, 0.062, 0.174, 0.141, 0.096, 0.079, 0.119, 0.055],
  [0.251, 0.2, 0.283, 0.091, 0.103, 0.02, 0.062, 1, 0.156, 0.057, 0.083, 0.041, 0.12, 0.07],
  [0.47, 0.245, 0.306, 0.106, 0.124, 0.121, 0.174, 0.156, 1, 0.255, 0.078, 0.179, 0.15, 0.029],
  [0.354, 0.211, 0.232, 0.062, 0.043, 0.116, 0.141, 0.057, 0.255, 1, 0.084, 0.103, 0.102, -0.013],
  [0.202, 0.105, 0.155, 0.033, 0.037, 0.028, 0.096, 0.083, 0.078, 0.084, 1, 0.072, 0.102, 0.072],
  [0.19, 0.112, 0.13, 0.045, 0.042, 0.048, 0.079, 0.041, 0.179, 0.103, 0.072, 1, 0.022, 0.02],
  [0.255, 0.103, 0.167, 0.145, 0.155, 0.08, 0.119, 0.12, 0.15, 0.102, 0.102, 0.022, 1, 0.2],
  [0.196, 0.065, 0.062, 0.219, 0.219, 0.044, 0.055, 0.07, 0.029, -0.013, 0.072, 0.02, 0.2, 1]
];

// src/anycat.ts
var ZERO = () => ({
  minutes: 0,
  fgm: 0,
  fga: 0,
  ftm: 0,
  fta: 0,
  fg3m: 0,
  fg3a: 0,
  oreb: 0,
  dreb: 0,
  ast: 0,
  stl: 0,
  blk: 0,
  turnovers: 0,
  pf: 0,
  dd: 0,
  td: 0
});
var BASE_KEYS = Object.keys(ZERO());
var def = (code, label, num, extra = {}) => ({ code, label, num, ...extra });
var REGISTRY = [
  def("MIN", "Minutes played", { minutes: 1 }),
  def("FGM", "Field goals made", { fgm: 1 }),
  def("FGA", "Field goals attempted", { fga: 1 }),
  def("FG%", "Field goal percentage", { fgm: 1 }, { den: { fga: 1 } }),
  def("FTM", "Free throws made", { ftm: 1 }),
  def("FTA", "Free throws attempted", { fta: 1 }),
  def("FT%", "Free throw percentage", { ftm: 1 }, { den: { fta: 1 } }),
  def("3PM", "3-pointers made", { fg3m: 1 }),
  def("3PA", "3-pointers attempted", { fg3a: 1 }),
  def("3P%", "3-point percentage", { fg3m: 1 }, { den: { fg3a: 1 } }),
  def("PTS", "Points", { fgm: 2, fg3m: 1, ftm: 1 }),
  def("REB", "Rebounds", { oreb: 1, dreb: 1 }),
  def("OREB", "Offensive rebounds", { oreb: 1 }),
  def("DREB", "Defensive rebounds", { dreb: 1 }),
  def("AST", "Assists", { ast: 1 }),
  def("STL", "Steals", { stl: 1 }),
  def("BLK", "Blocks", { blk: 1 }),
  def("TO", "Turnovers", { turnovers: 1 }, { lower: true }),
  def("PF", "Personal fouls", { pf: 1 }, { lower: true }),
  def("A/T", "Assist to turnover ratio", { ast: 1 }, { den: { turnovers: 1 } }),
  def("DD", "Double-doubles", { dd: 1 }),
  def("TD", "Triple-doubles", { td: 1 })
];
var BY_CODE = new Map(REGISTRY.map((d) => [d.code, d]));
var SUPPORTED_CATEGORIES = REGISTRY.map((d) => d.code);
var ALIASES = {};
var alias = (code, ...names) => {
  for (const n of [code, ...names])
    ALIASES[norm(n)] = code;
};
function norm(s) {
  return s.toUpperCase().replace(/[^A-Z0-9%/]/g, "");
}
alias("MIN", "Minutes", "Minutes Played");
alias("FGM", "Field Goals Made", "FG Made");
alias("FGA", "Field Goals Attempted", "FG Attempted");
alias("FG%", "Field Goal Percentage", "FG Pct");
alias("FTM", "Free Throws Made");
alias("FTA", "Free Throws Attempted");
alias("FT%", "Free Throw Percentage", "FT Pct");
alias("3PM", "3PTM", "3PT", "3-point Shots Made", "3-Pointers Made", "Three Pointers Made", "Threes", "3PTS");
alias("3PA", "3PTA", "3-point Shots Attempted", "3-Pointers Attempted");
alias("3P%", "3PT%", "3-point Percentage", "3-Point Field Goal Percentage");
alias("PTS", "Points", "Points Scored");
alias("REB", "Rebounds", "Total Rebounds");
alias("OREB", "Offensive Rebounds");
alias("DREB", "Defensive Rebounds");
alias("AST", "Assists");
alias("STL", "ST", "Steals");
alias("BLK", "BS", "Blocks", "Blocked Shots");
alias("TO", "TOV", "Turnovers");
alias("PF", "Fouls", "Personal Fouls");
alias("A/T", "AST/TO", "Assist/Turnover Ratio", "Assist to Turnover Ratio");
alias("DD", "Double Doubles", "Double-Doubles", "Double Double");
alias("TD", "Triple Doubles", "Triple-Doubles", "Triple Double");
var linCache = new WeakMap;
var categoryCode = (name) => ALIASES[norm(name)];
function choleskyOf(m) {
  const n = m.length;
  const L = Array.from({ length: n }, () => Array(n).fill(0));
  for (let i = 0;i < n; i++)
    for (let j = 0;j <= i; j++) {
      let s = m[i][j];
      for (let k = 0;k < j; k++)
        s -= L[i][k] * L[j][k];
      if (i === j) {
        if (s <= 0)
          throw new Error("BASE_LUCK_CORRELATION is not positive definite");
        L[i][j] = Math.sqrt(s);
      } else
        L[i][j] = s / L[j][j];
    }
  return L;
}
var LUCK_CHOL = choleskyOf(BASE_LUCK_CORRELATION);
var Z_BUF = Array(LUCK_STATS.length).fill(0);
var MISSED = {};
for (const [att, made, ...names] of [["FGA", "FGM", "Field goals missed", "Missed field goals", "FG missed", "FGMISS"], ["FTA", "FTM", "Free throws missed", "Missed free throws", "FT missed", "FTMISS"], ["3PA", "3PM", "3-pointers missed", "Missed 3-pointers", "3P missed", "3PMISS"]])
  for (const n of names)
    MISSED[norm(n)] = { att, made };
var UNTRACKED = new Set(["technical fouls", "flagrant fouls", "ejections", "quadruple doubles", "quadruple-doubles", "technical foul", "flagrant foul", "ejection", "quad doubles", "quad-doubles"].map((n) => norm(n)));

// node_modules/fast-xml-parser/src/util.js
var nameStartChar = ":A-Za-z_\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD";
var nameChar = nameStartChar + "\\-.\\d\\u00B7\\u0300-\\u036F\\u203F-\\u2040";
var nameRegexp = "[" + nameStartChar + "][" + nameChar + "]*";
var regexName = new RegExp("^" + nameRegexp + "$");
function getAllMatches(string, regex) {
  const matches = [];
  let match = regex.exec(string);
  while (match) {
    const allmatches = [];
    allmatches.startIndex = regex.lastIndex - match[0].length;
    const len = match.length;
    for (let index = 0;index < len; index++) {
      allmatches.push(match[index]);
    }
    matches.push(allmatches);
    match = regex.exec(string);
  }
  return matches;
}
var isName = function(string) {
  const match = regexName.exec(string);
  return !(match === null || typeof match === "undefined");
};
function isExist(v) {
  return typeof v !== "undefined";
}
var DANGEROUS_PROPERTY_NAMES = [
  "hasOwnProperty",
  "toString",
  "valueOf",
  "__defineGetter__",
  "__defineSetter__",
  "__lookupGetter__",
  "__lookupSetter__"
];
var criticalProperties = ["__proto__", "constructor", "prototype"];

// node_modules/fast-xml-parser/src/validator.js
var defaultOptions = {
  allowBooleanAttributes: false,
  unpairedTags: []
};
function validate(xmlData, options) {
  options = Object.assign({}, defaultOptions, options);
  const tags = [];
  let tagFound = false;
  let reachedRoot = false;
  if (xmlData[0] === "\uFEFF") {
    xmlData = xmlData.substr(1);
  }
  for (let i = 0;i < xmlData.length; i++) {
    if (xmlData[i] === "<" && xmlData[i + 1] === "?") {
      i += 2;
      i = readPI(xmlData, i);
      if (i.err)
        return i;
    } else if (xmlData[i] === "<") {
      let tagStartPos = i;
      i++;
      if (xmlData[i] === "!") {
        i = readCommentAndCDATA(xmlData, i);
        continue;
      } else {
        let closingTag = false;
        if (xmlData[i] === "/") {
          closingTag = true;
          i++;
        }
        let tagName = "";
        for (;i < xmlData.length && xmlData[i] !== ">" && xmlData[i] !== " " && xmlData[i] !== "\t" && xmlData[i] !== `
` && xmlData[i] !== "\r"; i++) {
          tagName += xmlData[i];
        }
        tagName = tagName.trim();
        if (tagName[tagName.length - 1] === "/") {
          tagName = tagName.substring(0, tagName.length - 1);
          i--;
        }
        if (!validateTagName(tagName)) {
          let msg;
          if (tagName.trim().length === 0) {
            msg = "Invalid space after '<'.";
          } else {
            msg = "Tag '" + tagName + "' is an invalid name.";
          }
          return getErrorObject("InvalidTag", msg, getLineNumberForPosition(xmlData, i));
        }
        const result = readAttributeStr(xmlData, i);
        if (result === false) {
          return getErrorObject("InvalidAttr", "Attributes for '" + tagName + "' have open quote.", getLineNumberForPosition(xmlData, i));
        }
        let attrStr = result.value;
        i = result.index;
        if (attrStr[attrStr.length - 1] === "/") {
          const attrStrStart = i - attrStr.length;
          attrStr = attrStr.substring(0, attrStr.length - 1);
          const isValid = validateAttributeString(attrStr, options);
          if (isValid === true) {
            tagFound = true;
          } else {
            return getErrorObject(isValid.err.code, isValid.err.msg, getLineNumberForPosition(xmlData, attrStrStart + isValid.err.line));
          }
        } else if (closingTag) {
          if (!result.tagClosed) {
            return getErrorObject("InvalidTag", "Closing tag '" + tagName + "' doesn't have proper closing.", getLineNumberForPosition(xmlData, i));
          } else if (attrStr.trim().length > 0) {
            return getErrorObject("InvalidTag", "Closing tag '" + tagName + "' can't have attributes or invalid starting.", getLineNumberForPosition(xmlData, tagStartPos));
          } else if (tags.length === 0) {
            return getErrorObject("InvalidTag", "Closing tag '" + tagName + "' has not been opened.", getLineNumberForPosition(xmlData, tagStartPos));
          } else {
            const otg = tags.pop();
            if (tagName !== otg.tagName) {
              let openPos = getLineNumberForPosition(xmlData, otg.tagStartPos);
              return getErrorObject("InvalidTag", "Expected closing tag '" + otg.tagName + "' (opened in line " + openPos.line + ", col " + openPos.col + ") instead of closing tag '" + tagName + "'.", getLineNumberForPosition(xmlData, tagStartPos));
            }
            if (tags.length == 0) {
              reachedRoot = true;
            }
          }
        } else {
          const isValid = validateAttributeString(attrStr, options);
          if (isValid !== true) {
            return getErrorObject(isValid.err.code, isValid.err.msg, getLineNumberForPosition(xmlData, i - attrStr.length + isValid.err.line));
          }
          if (reachedRoot === true) {
            return getErrorObject("InvalidXml", "Multiple possible root nodes found.", getLineNumberForPosition(xmlData, i));
          } else if (options.unpairedTags.indexOf(tagName) !== -1) {} else {
            tags.push({ tagName, tagStartPos });
          }
          tagFound = true;
        }
        for (i++;i < xmlData.length; i++) {
          if (xmlData[i] === "<") {
            if (xmlData[i + 1] === "!") {
              i++;
              i = readCommentAndCDATA(xmlData, i);
              continue;
            } else if (xmlData[i + 1] === "?") {
              i = readPI(xmlData, ++i);
              if (i.err)
                return i;
            } else {
              break;
            }
          } else if (xmlData[i] === "&") {
            const afterAmp = validateAmpersand(xmlData, i);
            if (afterAmp == -1)
              return getErrorObject("InvalidChar", "char '&' is not expected.", getLineNumberForPosition(xmlData, i));
            i = afterAmp;
          } else {
            if (reachedRoot === true && !isWhiteSpace(xmlData[i])) {
              return getErrorObject("InvalidXml", "Extra text at the end", getLineNumberForPosition(xmlData, i));
            }
          }
        }
        if (xmlData[i] === "<") {
          i--;
        }
      }
    } else {
      if (isWhiteSpace(xmlData[i])) {
        continue;
      }
      return getErrorObject("InvalidChar", "char '" + xmlData[i] + "' is not expected.", getLineNumberForPosition(xmlData, i));
    }
  }
  if (!tagFound) {
    return getErrorObject("InvalidXml", "Start tag expected.", 1);
  } else if (tags.length == 1) {
    return getErrorObject("InvalidTag", "Unclosed tag '" + tags[0].tagName + "'.", getLineNumberForPosition(xmlData, tags[0].tagStartPos));
  } else if (tags.length > 0) {
    return getErrorObject("InvalidXml", "Invalid '" + JSON.stringify(tags.map((t) => t.tagName), null, 4).replace(/\r?\n/g, "") + "' found.", { line: 1, col: 1 });
  }
  return true;
}
function isWhiteSpace(char) {
  return char === " " || char === "\t" || char === `
` || char === "\r";
}
function readPI(xmlData, i) {
  const start = i;
  for (;i < xmlData.length; i++) {
    if (xmlData[i] == "?" || xmlData[i] == " ") {
      const tagname = xmlData.substr(start, i - start);
      if (i > 5 && tagname === "xml") {
        return getErrorObject("InvalidXml", "XML declaration allowed only at the start of the document.", getLineNumberForPosition(xmlData, i));
      } else if (xmlData[i] == "?" && xmlData[i + 1] == ">") {
        i++;
        break;
      } else {
        continue;
      }
    }
  }
  return i;
}
function readCommentAndCDATA(xmlData, i) {
  if (xmlData.length > i + 5 && xmlData[i + 1] === "-" && xmlData[i + 2] === "-") {
    for (i += 3;i < xmlData.length; i++) {
      if (xmlData[i] === "-" && xmlData[i + 1] === "-" && xmlData[i + 2] === ">") {
        i += 2;
        break;
      }
    }
  } else if (xmlData.length > i + 8 && xmlData[i + 1] === "D" && xmlData[i + 2] === "O" && xmlData[i + 3] === "C" && xmlData[i + 4] === "T" && xmlData[i + 5] === "Y" && xmlData[i + 6] === "P" && xmlData[i + 7] === "E") {
    let angleBracketsCount = 1;
    for (i += 8;i < xmlData.length; i++) {
      if (xmlData[i] === "<") {
        angleBracketsCount++;
      } else if (xmlData[i] === ">") {
        angleBracketsCount--;
        if (angleBracketsCount === 0) {
          break;
        }
      }
    }
  } else if (xmlData.length > i + 9 && xmlData[i + 1] === "[" && xmlData[i + 2] === "C" && xmlData[i + 3] === "D" && xmlData[i + 4] === "A" && xmlData[i + 5] === "T" && xmlData[i + 6] === "A" && xmlData[i + 7] === "[") {
    for (i += 8;i < xmlData.length; i++) {
      if (xmlData[i] === "]" && xmlData[i + 1] === "]" && xmlData[i + 2] === ">") {
        i += 2;
        break;
      }
    }
  }
  return i;
}
var doubleQuote = '"';
var singleQuote = "'";
function readAttributeStr(xmlData, i) {
  let attrStr = "";
  let startChar = "";
  let tagClosed = false;
  for (;i < xmlData.length; i++) {
    if (xmlData[i] === doubleQuote || xmlData[i] === singleQuote) {
      if (startChar === "") {
        startChar = xmlData[i];
      } else if (startChar !== xmlData[i]) {} else {
        startChar = "";
      }
    } else if (xmlData[i] === ">") {
      if (startChar === "") {
        tagClosed = true;
        break;
      }
    }
    attrStr += xmlData[i];
  }
  if (startChar !== "") {
    return false;
  }
  return {
    value: attrStr,
    index: i,
    tagClosed
  };
}
function scanAttributeTokens(attrStr) {
  const tokens = [];
  const len = attrStr.length;
  let i = 0;
  while (i < len) {
    const tokenStart = i;
    while (i < len && isWhiteSpace(attrStr[i]))
      i++;
    if (i >= len)
      break;
    if (attrStr[i] === "=") {
      i++;
      continue;
    }
    const leadingWs = attrStr.slice(tokenStart, i);
    const nameStart = i;
    while (i < len && !isWhiteSpace(attrStr[i]) && attrStr[i] !== "=")
      i++;
    const name = attrStr.slice(nameStart, i);
    let equalsGroup;
    let j = i;
    while (j < len && isWhiteSpace(attrStr[j]))
      j++;
    if (j < len && attrStr[j] === "=") {
      equalsGroup = attrStr.slice(i, j + 1);
      i = j + 1;
    }
    let quoteChar;
    let value;
    let k = i;
    while (k < len && isWhiteSpace(attrStr[k]))
      k++;
    if (k < len && (attrStr[k] === '"' || attrStr[k] === "'")) {
      const valueStart = k + 1;
      const closeIdx = attrStr.indexOf(attrStr[k], valueStart);
      if (closeIdx !== -1) {
        quoteChar = attrStr[k];
        value = attrStr.slice(valueStart, closeIdx);
        i = closeIdx + 1;
      }
    }
    const token = { startIndex: tokenStart };
    token[1] = leadingWs;
    token[2] = name;
    token[3] = equalsGroup;
    token[4] = quoteChar !== undefined ? true : undefined;
    token[5] = quoteChar;
    token[6] = value;
    tokens.push(token);
  }
  return tokens;
}
function validateAttributeString(attrStr, options) {
  const matches = scanAttributeTokens(attrStr);
  const attrNames = {};
  for (let i = 0;i < matches.length; i++) {
    if (matches[i][1].length === 0) {
      return getErrorObject("InvalidAttr", "Attribute '" + matches[i][2] + "' has no space in starting.", getPositionFromMatch(matches[i]));
    } else if (matches[i][3] !== undefined && matches[i][4] === undefined) {
      return getErrorObject("InvalidAttr", "Attribute '" + matches[i][2] + "' is without value.", getPositionFromMatch(matches[i]));
    } else if (matches[i][3] === undefined && !options.allowBooleanAttributes) {
      return getErrorObject("InvalidAttr", "boolean attribute '" + matches[i][2] + "' is not allowed.", getPositionFromMatch(matches[i]));
    }
    const attrName = matches[i][2];
    if (!validateAttrName(attrName)) {
      return getErrorObject("InvalidAttr", "Attribute '" + attrName + "' is an invalid name.", getPositionFromMatch(matches[i]));
    }
    if (!Object.prototype.hasOwnProperty.call(attrNames, attrName)) {
      attrNames[attrName] = 1;
    } else {
      return getErrorObject("InvalidAttr", "Attribute '" + attrName + "' is repeated.", getPositionFromMatch(matches[i]));
    }
  }
  return true;
}
function validateNumberAmpersand(xmlData, i) {
  let re = /\d/;
  if (xmlData[i] === "x") {
    i++;
    re = /[\da-fA-F]/;
  }
  for (;i < xmlData.length; i++) {
    if (xmlData[i] === ";")
      return i;
    if (!xmlData[i].match(re))
      break;
  }
  return -1;
}
function validateAmpersand(xmlData, i) {
  i++;
  if (xmlData[i] === ";")
    return -1;
  if (xmlData[i] === "#") {
    i++;
    return validateNumberAmpersand(xmlData, i);
  }
  let count = 0;
  for (;i < xmlData.length; i++, count++) {
    if (xmlData[i].match(/\w/) && count < 20)
      continue;
    if (xmlData[i] === ";")
      break;
    return -1;
  }
  return i;
}
function getErrorObject(code, message, lineNumber) {
  return {
    err: {
      code,
      msg: message,
      line: lineNumber.line || lineNumber,
      col: lineNumber.col
    }
  };
}
function validateAttrName(attrName) {
  return isName(attrName);
}
function validateTagName(tagname) {
  return isName(tagname);
}
function getLineNumberForPosition(xmlData, index) {
  const lines = xmlData.substring(0, index).split(/\r?\n/);
  return {
    line: lines.length,
    col: lines[lines.length - 1].length + 1
  };
}
function getPositionFromMatch(match) {
  return match.startIndex + match[1].length;
}

// node_modules/@nodable/entities/src/entities.js
var CURRENCY = {
  cent: "¢",
  pound: "£",
  curren: "¤",
  yen: "¥",
  euro: "€",
  dollar: "$",
  fnof: "ƒ",
  inr: "₹",
  af: "؋",
  birr: "ብር",
  peso: "₱",
  rub: "₽",
  won: "₩",
  yuan: "¥",
  cedil: "¸"
};
var XML = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  quot: '"'
};
var COMMON_HTML = {
  nbsp: " ",
  copy: "©",
  reg: "®",
  trade: "™",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  laquo: "«",
  raquo: "»",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  bull: "•",
  para: "¶",
  sect: "§",
  deg: "°",
  frac12: "½",
  frac14: "¼",
  frac34: "¾"
};

// node_modules/@nodable/entities/src/EntityDecoder.js
var ENTITY_ACTION = Object.freeze({
  ALLOW: "allow",
  BLOCK: "block",
  THROW: "throw"
});
var SPECIAL_CHARS = new Set("!?\\\\/[]$%{}^&*()<>|+");
function validateEntityName(name) {
  if (name[0] === "#") {
    throw new Error(`[EntityReplacer] Invalid character '#' in entity name: "${name}"`);
  }
  for (const ch of name) {
    if (SPECIAL_CHARS.has(ch)) {
      throw new Error(`[EntityReplacer] Invalid character '${ch}' in entity name: "${name}"`);
    }
  }
  return name;
}
function mergeEntityMaps(...maps) {
  const out = Object.create(null);
  for (const map of maps) {
    if (!map)
      continue;
    for (const key of Object.keys(map)) {
      const raw = map[key];
      if (typeof raw === "string") {
        out[key] = raw;
      } else if (raw && typeof raw === "object" && raw.val !== undefined) {
        const val = raw.val;
        if (typeof val === "string") {
          out[key] = val;
        }
      }
    }
  }
  return out;
}
var LIMIT_TIER_EXTERNAL = "external";
var LIMIT_TIER_BASE = "base";
var LIMIT_TIER_ALL = "all";
function parseLimitTiers(raw) {
  if (!raw || raw === LIMIT_TIER_EXTERNAL)
    return new Set([LIMIT_TIER_EXTERNAL]);
  if (raw === LIMIT_TIER_ALL)
    return new Set([LIMIT_TIER_ALL]);
  if (raw === LIMIT_TIER_BASE)
    return new Set([LIMIT_TIER_BASE]);
  if (Array.isArray(raw))
    return new Set(raw);
  return new Set([LIMIT_TIER_EXTERNAL]);
}
var NCR_LEVEL = Object.freeze({ allow: 0, leave: 1, remove: 2, throw: 3 });
var XML10_ALLOWED_C0 = new Set([9, 10, 13]);
function parseNCRConfig(ncr) {
  if (!ncr) {
    return { xmlVersion: 1, onLevel: NCR_LEVEL.allow, nullLevel: NCR_LEVEL.remove };
  }
  const xmlVersion = ncr.xmlVersion === 1.1 ? 1.1 : 1;
  const onLevel = NCR_LEVEL[ncr.onNCR] ?? NCR_LEVEL.allow;
  const nullLevel = NCR_LEVEL[ncr.nullNCR] ?? NCR_LEVEL.remove;
  const clampedNull = Math.max(nullLevel, NCR_LEVEL.remove);
  return { xmlVersion, onLevel, nullLevel: clampedNull };
}

class EntityDecoder {
  constructor(options = {}) {
    this._limit = options.limit || {};
    this._maxTotalExpansions = this._limit.maxTotalExpansions || 0;
    this._maxExpandedLength = this._limit.maxExpandedLength || 0;
    this._postCheck = typeof options.postCheck === "function" ? options.postCheck : (r) => r;
    this._limitTiers = parseLimitTiers(this._limit.applyLimitsTo ?? LIMIT_TIER_EXTERNAL);
    this._numericAllowed = options.numericAllowed ?? true;
    this._baseMap = mergeEntityMaps(XML, options.namedEntities || null);
    this._externalMap = Object.create(null);
    this._inputMap = Object.create(null);
    this._totalExpansions = 0;
    this._expandedLength = 0;
    this._removeSet = new Set(options.remove && Array.isArray(options.remove) ? options.remove : []);
    this._leaveSet = new Set(options.leave && Array.isArray(options.leave) ? options.leave : []);
    const ncrCfg = parseNCRConfig(options.ncr);
    this._ncrXmlVersion = ncrCfg.xmlVersion;
    this._ncrOnLevel = ncrCfg.onLevel;
    this._ncrNullLevel = ncrCfg.nullLevel;
    this._onExternalEntity = typeof options.onExternalEntity === "function" ? options.onExternalEntity : null;
    this._onInputEntity = typeof options.onInputEntity === "function" ? options.onInputEntity : null;
  }
  _applyRegistrationHook(hook, name, value, context) {
    if (!hook)
      return true;
    const action = hook(name, value);
    if (action === ENTITY_ACTION.BLOCK)
      return false;
    if (action === ENTITY_ACTION.THROW) {
      throw new Error(`[EntityDecoder] Registration of ${context} entity "&${name};" was rejected by hook`);
    }
    return true;
  }
  setExternalEntities(map) {
    if (map) {
      for (const key of Object.keys(map)) {
        validateEntityName(key);
      }
    }
    if (!this._onExternalEntity) {
      this._externalMap = mergeEntityMaps(map);
      return;
    }
    const flat = mergeEntityMaps(map);
    const filtered = Object.create(null);
    for (const [name, value] of Object.entries(flat)) {
      if (this._applyRegistrationHook(this._onExternalEntity, name, value, "external")) {
        filtered[name] = value;
      }
    }
    this._externalMap = filtered;
  }
  addExternalEntity(key, value) {
    validateEntityName(key);
    if (typeof value === "string" && value.indexOf("&") === -1) {
      if (this._applyRegistrationHook(this._onExternalEntity, key, value, "external")) {
        this._externalMap[key] = value;
      }
    }
  }
  addInputEntities(map) {
    this._totalExpansions = 0;
    this._expandedLength = 0;
    if (!this._onInputEntity) {
      this._inputMap = mergeEntityMaps(map);
      return;
    }
    const flat = mergeEntityMaps(map);
    const filtered = Object.create(null);
    for (const [name, value] of Object.entries(flat)) {
      if (this._applyRegistrationHook(this._onInputEntity, name, value, "input")) {
        filtered[name] = value;
      }
    }
    this._inputMap = filtered;
  }
  reset() {
    this._inputMap = Object.create(null);
    this._totalExpansions = 0;
    this._expandedLength = 0;
    return this;
  }
  setXmlVersion(version) {
    this._ncrXmlVersion = version === 1.1 ? 1.1 : 1;
  }
  decode(str) {
    if (typeof str !== "string" || str.length === 0)
      return str;
    if (str.indexOf("&") === -1)
      return str;
    const original = str;
    const chunks = [];
    const len = str.length;
    let last = 0;
    let i = 0;
    const limitExpansions = this._maxTotalExpansions > 0;
    const limitLength = this._maxExpandedLength > 0;
    const checkLimits = limitExpansions || limitLength;
    while (i < len) {
      if (str.charCodeAt(i) !== 38) {
        i++;
        continue;
      }
      let j = i + 1;
      while (j < len && str.charCodeAt(j) !== 59 && j - i <= 32)
        j++;
      if (j >= len || str.charCodeAt(j) !== 59) {
        i++;
        continue;
      }
      const token = str.slice(i + 1, j);
      if (token.length === 0) {
        i++;
        continue;
      }
      let replacement;
      let tier;
      if (this._removeSet.has(token)) {
        replacement = "";
        if (tier === undefined) {
          tier = LIMIT_TIER_EXTERNAL;
        }
      } else if (this._leaveSet.has(token)) {
        i++;
        continue;
      } else if (token.charCodeAt(0) === 35) {
        const ncrResult = this._resolveNCR(token);
        if (ncrResult === undefined) {
          i++;
          continue;
        }
        replacement = ncrResult;
        tier = LIMIT_TIER_BASE;
      } else {
        const resolved = this._resolveName(token);
        replacement = resolved?.value;
        tier = resolved?.tier;
      }
      if (replacement === undefined) {
        i++;
        continue;
      }
      if (i > last)
        chunks.push(str.slice(last, i));
      chunks.push(replacement);
      last = j + 1;
      i = last;
      if (checkLimits && this._tierCounts(tier)) {
        if (limitExpansions) {
          this._totalExpansions++;
          if (this._totalExpansions > this._maxTotalExpansions) {
            throw new Error(`[EntityReplacer] Entity expansion count limit exceeded: ` + `${this._totalExpansions} > ${this._maxTotalExpansions}`);
          }
        }
        if (limitLength) {
          const delta = replacement.length - (token.length + 2);
          if (delta > 0) {
            this._expandedLength += delta;
            if (this._expandedLength > this._maxExpandedLength) {
              throw new Error(`[EntityReplacer] Expanded content length limit exceeded: ` + `${this._expandedLength} > ${this._maxExpandedLength}`);
            }
          }
        }
      }
    }
    if (last < len)
      chunks.push(str.slice(last));
    const result = chunks.length === 0 ? str : chunks.join("");
    return this._postCheck(result, original);
  }
  _tierCounts(tier) {
    if (this._limitTiers.has(LIMIT_TIER_ALL))
      return true;
    return this._limitTiers.has(tier);
  }
  _resolveName(name) {
    if (name in this._inputMap)
      return { value: this._inputMap[name], tier: LIMIT_TIER_EXTERNAL };
    if (name in this._externalMap)
      return { value: this._externalMap[name], tier: LIMIT_TIER_EXTERNAL };
    if (name in this._baseMap)
      return { value: this._baseMap[name], tier: LIMIT_TIER_BASE };
    return;
  }
  _classifyNCR(cp) {
    if (cp === 0)
      return this._ncrNullLevel;
    if (cp >= 55296 && cp <= 57343)
      return NCR_LEVEL.remove;
    if (this._ncrXmlVersion === 1) {
      if (cp >= 1 && cp <= 31 && !XML10_ALLOWED_C0.has(cp))
        return NCR_LEVEL.remove;
    }
    return -1;
  }
  _applyNCRAction(action, token, cp) {
    switch (action) {
      case NCR_LEVEL.allow:
        return String.fromCodePoint(cp);
      case NCR_LEVEL.remove:
        return "";
      case NCR_LEVEL.leave:
        return;
      case NCR_LEVEL.throw:
        throw new Error(`[EntityDecoder] Prohibited numeric character reference ` + `&${token}; (U+${cp.toString(16).toUpperCase().padStart(4, "0")})`);
      default:
        return String.fromCodePoint(cp);
    }
  }
  _resolveNCR(token) {
    const second = token.charCodeAt(1);
    let cp;
    if (second === 120 || second === 88) {
      cp = parseInt(token.slice(2), 16);
    } else {
      cp = parseInt(token.slice(1), 10);
    }
    if (Number.isNaN(cp) || cp < 0 || cp > 1114111)
      return;
    const minimum = this._classifyNCR(cp);
    if (!this._numericAllowed && minimum < NCR_LEVEL.remove)
      return;
    const effective = minimum === -1 ? this._ncrOnLevel : Math.max(this._ncrOnLevel, minimum);
    return this._applyNCRAction(effective, token, cp);
  }
}
// node_modules/fast-xml-parser/src/xmlparser/OptionsBuilder.js
var defaultOnDangerousProperty = (name) => {
  if (DANGEROUS_PROPERTY_NAMES.includes(name)) {
    return "__" + name;
  }
  return name;
};
var defaultOptions2 = {
  preserveOrder: false,
  attributeNamePrefix: "@_",
  attributesGroupName: false,
  textNodeName: "#text",
  ignoreAttributes: true,
  removeNSPrefix: false,
  allowBooleanAttributes: false,
  parseTagValue: true,
  parseAttributeValue: false,
  trimValues: true,
  cdataPropName: false,
  numberParseOptions: {
    hex: true,
    leadingZeros: true,
    eNotation: true,
    unicode: false
  },
  tagValueProcessor: function(tagName, val) {
    return val;
  },
  attributeValueProcessor: function(attrName, val) {
    return val;
  },
  stopNodes: [],
  alwaysCreateTextNode: false,
  isArray: () => false,
  commentPropName: false,
  unpairedTags: [],
  processEntities: true,
  htmlEntities: false,
  entityDecoder: null,
  ignoreDeclaration: false,
  ignorePiTags: false,
  transformTagName: false,
  transformAttributeName: false,
  updateTag: function(tagName, jPath, attrs) {
    return tagName;
  },
  captureMetaData: false,
  maxNestedTags: 100,
  strictReservedNames: true,
  jPath: true,
  onDangerousProperty: defaultOnDangerousProperty
};
function validatePropertyName(propertyName, optionName) {
  if (typeof propertyName !== "string") {
    return;
  }
  const normalized = propertyName.toLowerCase();
  if (DANGEROUS_PROPERTY_NAMES.some((dangerous) => normalized === dangerous.toLowerCase())) {
    throw new Error(`[SECURITY] Invalid ${optionName}: "${propertyName}" is a reserved JavaScript keyword that could cause prototype pollution`);
  }
  if (criticalProperties.some((dangerous) => normalized === dangerous.toLowerCase())) {
    throw new Error(`[SECURITY] Invalid ${optionName}: "${propertyName}" is a reserved JavaScript keyword that could cause prototype pollution`);
  }
}
function normalizeProcessEntities(value, htmlEntities) {
  if (typeof value === "boolean") {
    return {
      enabled: value,
      maxEntitySize: 1e4,
      maxExpansionDepth: 1e4,
      maxTotalExpansions: Infinity,
      maxExpandedLength: 1e5,
      maxEntityCount: 1000,
      allowedTags: null,
      tagFilter: null,
      appliesTo: "all"
    };
  }
  if (typeof value === "object" && value !== null) {
    return {
      enabled: value.enabled !== false,
      maxEntitySize: Math.max(1, value.maxEntitySize ?? 1e4),
      maxExpansionDepth: Math.max(1, value.maxExpansionDepth ?? 1e4),
      maxTotalExpansions: Math.max(1, value.maxTotalExpansions ?? Infinity),
      maxExpandedLength: Math.max(1, value.maxExpandedLength ?? 1e5),
      maxEntityCount: Math.max(1, value.maxEntityCount ?? 1000),
      allowedTags: value.allowedTags ?? null,
      tagFilter: value.tagFilter ?? null,
      appliesTo: value.appliesTo ?? "all"
    };
  }
  return normalizeProcessEntities(true);
}
var buildOptions = function(options) {
  const built = Object.assign({}, defaultOptions2, options);
  const propertyNameOptions = [
    { value: built.attributeNamePrefix, name: "attributeNamePrefix" },
    { value: built.attributesGroupName, name: "attributesGroupName" },
    { value: built.textNodeName, name: "textNodeName" },
    { value: built.cdataPropName, name: "cdataPropName" },
    { value: built.commentPropName, name: "commentPropName" }
  ];
  for (const { value, name } of propertyNameOptions) {
    if (value) {
      validatePropertyName(value, name);
    }
  }
  if (built.onDangerousProperty === null) {
    built.onDangerousProperty = defaultOnDangerousProperty;
  }
  built.processEntities = normalizeProcessEntities(built.processEntities, built.htmlEntities);
  built.unpairedTagsSet = new Set(built.unpairedTags);
  if (built.stopNodes && Array.isArray(built.stopNodes)) {
    built.stopNodes = built.stopNodes.map((node) => {
      if (typeof node === "string" && node.startsWith("*.")) {
        return ".." + node.substring(2);
      }
      return node;
    });
  }
  return built;
};

// node_modules/fast-xml-parser/src/xmlparser/xmlNode.js
var METADATA_SYMBOL;
if (typeof Symbol !== "function") {
  METADATA_SYMBOL = "@@xmlMetadata";
} else {
  METADATA_SYMBOL = Symbol("XML Node Metadata");
}

class XmlNode {
  constructor(tagname) {
    this.tagname = tagname;
    this.child = [];
    this[":@"] = Object.create(null);
  }
  add(key, val) {
    if (key === "__proto__")
      key = "#__proto__";
    this.child.push({ [key]: val });
  }
  addChild(node, startIndex) {
    if (node.tagname === "__proto__")
      node.tagname = "#__proto__";
    if (node[":@"] && Object.keys(node[":@"]).length > 0) {
      this.child.push({ [node.tagname]: node.child, [":@"]: node[":@"] });
    } else {
      this.child.push({ [node.tagname]: node.child });
    }
    this.addStartIndex(startIndex);
  }
  addStartIndex(startIndex) {
    if (startIndex !== undefined) {
      this.child[this.child.length - 1][METADATA_SYMBOL] = { startIndex };
    }
  }
  addEndIndex(endIndex) {
    const lastChild = this.child[this.child.length - 1];
    if (lastChild !== undefined && lastChild[METADATA_SYMBOL] !== undefined && lastChild[METADATA_SYMBOL].endIndex === undefined) {
      lastChild[METADATA_SYMBOL].endIndex = endIndex;
    }
  }
  static getMetaDataSymbol() {
    return METADATA_SYMBOL;
  }
}

// node_modules/xml-naming/src/index.js
var nameStartChar10 = ":A-Za-z_" + "À-ÖØ-öø-˿" + "Ͱ-ͽ" + "Ϳ-҆҈-῿" + "‌-‍" + "⁰-↏" + "Ⰰ-⿯" + "、-퟿" + "豈-﷏" + "ﷰ-�";
var nameChar10 = nameStartChar10 + "\\-\\.\\d" + "·" + "̀-ͯ" + "‿-⁀";
var nameStartChar11 = ":A-Za-z_" + "À-˿" + "Ͱ-ͽ" + "Ϳ-҆҈-῿" + "‌-‍" + "⁰-↏" + "Ⰰ-⿯" + "、-퟿" + "豈-﷏" + "ﷰ-�" + "\uD800\uDC00-\uDB7F\uDFFF";
var nameChar11 = nameStartChar11 + "\\-\\.\\d" + "·" + "̀-ͯ" + "҇" + "‿-⁀";
var XML_WS = "\\x20\\x09\\x0D\\x0A";
var buildRegexes = (startChar, char, flags = "") => {
  const ncStart = startChar.replace(":", "");
  const ncChar = char.replace(":", "");
  const ncNamePat = `[${ncStart}][${ncChar}]*`;
  return {
    name: new RegExp(`^[${startChar}][${char}]*$`, flags),
    ncName: new RegExp(`^${ncNamePat}$`, flags),
    qName: new RegExp(`^${ncNamePat}(?::${ncNamePat})?$`, flags),
    nmToken: new RegExp(`^[${char}]+$`, flags),
    nmTokens: new RegExp(`^[${char}]+(?:[${XML_WS}]+[${char}]+)*$`, flags)
  };
};
var regexes10 = buildRegexes(nameStartChar10, nameChar10);
var regexes11 = buildRegexes(nameStartChar11, nameChar11, "u");
var nameStartCharAscii = ":A-Za-z_";
var nameCharAscii = nameStartCharAscii + "\\-\\.\\d";
var regexesAscii = buildRegexes(nameStartCharAscii, nameCharAscii);
var getRegexes = (xmlVersion = "1.0", asciiOnly = false) => {
  if (asciiOnly)
    return regexesAscii;
  return xmlVersion === "1.1" ? regexes11 : regexes10;
};
var qName = (str, { xmlVersion = "1.0", asciiOnly = false } = {}) => typeof str === "string" && getRegexes(xmlVersion, asciiOnly).qName.test(str);

// node_modules/fast-xml-parser/src/xmlparser/DocTypeReader.js
class DocTypeReader {
  constructor(options, xmlVersion) {
    this.suppressValidationErr = !options;
    this.options = options;
    this.xmlVersion = xmlVersion || 1;
  }
  setXmlVersion(xmlVersion = 1) {
    this.xmlVersion = xmlVersion;
  }
  readDocType(xmlData, i) {
    const entities = Object.create(null);
    let entityCount = 0;
    if (xmlData[i + 3] === "O" && xmlData[i + 4] === "C" && xmlData[i + 5] === "T" && xmlData[i + 6] === "Y" && xmlData[i + 7] === "P" && xmlData[i + 8] === "E") {
      i = i + 9;
      let angleBracketsCount = 1;
      let hasBody = false, comment = false;
      let quoteChar = null;
      let exp = "";
      for (;i < xmlData.length; i++) {
        if (quoteChar !== null) {
          if (xmlData[i] === quoteChar)
            quoteChar = null;
          exp += xmlData[i];
          continue;
        }
        if (!hasBody && !comment && (xmlData[i] === '"' || xmlData[i] === "'")) {
          quoteChar = xmlData[i];
          exp += xmlData[i];
          continue;
        }
        if (xmlData[i] === "<" && !comment) {
          if (hasBody && hasSeq(xmlData, "!ENTITY", i)) {
            i += 7;
            let entityName, val;
            [entityName, val, i] = this.readEntityExp(xmlData, i + 1, this.suppressValidationErr);
            if (val.indexOf("&") === -1) {
              if (this.options.enabled !== false && this.options.maxEntityCount != null && entityCount >= this.options.maxEntityCount) {
                throw new Error(`Entity count (${entityCount + 1}) exceeds maximum allowed (${this.options.maxEntityCount})`);
              }
              entities[entityName] = val;
              entityCount++;
            }
          } else if (hasBody && hasSeq(xmlData, "!ELEMENT", i)) {
            i += 8;
            const { index } = this.readElementExp(xmlData, i + 1);
            i = index;
          } else if (hasBody && hasSeq(xmlData, "!ATTLIST", i)) {
            i += 8;
          } else if (hasBody && hasSeq(xmlData, "!NOTATION", i)) {
            i += 9;
            const { index } = this.readNotationExp(xmlData, i + 1, this.suppressValidationErr);
            i = index;
          } else if (hasSeq(xmlData, "!--", i))
            comment = true;
          else
            throw new Error(`Invalid DOCTYPE`);
          angleBracketsCount++;
          exp = "";
        } else if (xmlData[i] === ">") {
          if (comment) {
            if (xmlData[i - 1] === "-" && xmlData[i - 2] === "-") {
              comment = false;
              angleBracketsCount--;
            }
          } else {
            angleBracketsCount--;
          }
          if (angleBracketsCount === 0) {
            break;
          }
        } else if (xmlData[i] === "[") {
          hasBody = true;
        } else {
          exp += xmlData[i];
        }
      }
      if (quoteChar !== null || angleBracketsCount !== 0) {
        throw new Error(`Unclosed DOCTYPE`);
      }
    } else {
      throw new Error(`Invalid Tag instead of DOCTYPE`);
    }
    return { entities, i };
  }
  readEntityExp(xmlData, i) {
    i = skipWhitespace(xmlData, i);
    const startIndex = i;
    while (i < xmlData.length && !/\s/.test(xmlData[i]) && xmlData[i] !== '"' && xmlData[i] !== "'") {
      i++;
    }
    let entityName = xmlData.substring(startIndex, i);
    validateEntityName2(entityName, { xmlVersion: this.xmlVersion });
    i = skipWhitespace(xmlData, i);
    if (!this.suppressValidationErr) {
      if (xmlData.substring(i, i + 6).toUpperCase() === "SYSTEM") {
        throw new Error("External entities are not supported");
      } else if (xmlData[i] === "%") {
        throw new Error("Parameter entities are not supported");
      }
    }
    let entityValue = "";
    [i, entityValue] = this.readIdentifierVal(xmlData, i, "entity");
    if (this.options.enabled !== false && this.options.maxEntitySize != null && entityValue.length > this.options.maxEntitySize) {
      throw new Error(`Entity "${entityName}" size (${entityValue.length}) exceeds maximum allowed size (${this.options.maxEntitySize})`);
    }
    i--;
    return [entityName, entityValue, i];
  }
  readNotationExp(xmlData, i) {
    i = skipWhitespace(xmlData, i);
    const startIndex = i;
    while (i < xmlData.length && !/\s/.test(xmlData[i])) {
      i++;
    }
    let notationName = xmlData.substring(startIndex, i);
    !this.suppressValidationErr && validateEntityName2(notationName, { xmlVersion: this.xmlVersion });
    i = skipWhitespace(xmlData, i);
    const identifierType = xmlData.substring(i, i + 6).toUpperCase();
    if (!this.suppressValidationErr && identifierType !== "SYSTEM" && identifierType !== "PUBLIC") {
      throw new Error(`Expected SYSTEM or PUBLIC, found "${identifierType}"`);
    }
    i += identifierType.length;
    i = skipWhitespace(xmlData, i);
    let publicIdentifier = null;
    let systemIdentifier = null;
    if (identifierType === "PUBLIC") {
      [i, publicIdentifier] = this.readIdentifierVal(xmlData, i, "publicIdentifier");
      i = skipWhitespace(xmlData, i);
      if (xmlData[i] === '"' || xmlData[i] === "'") {
        [i, systemIdentifier] = this.readIdentifierVal(xmlData, i, "systemIdentifier");
      }
    } else if (identifierType === "SYSTEM") {
      [i, systemIdentifier] = this.readIdentifierVal(xmlData, i, "systemIdentifier");
      if (!this.suppressValidationErr && !systemIdentifier) {
        throw new Error("Missing mandatory system identifier for SYSTEM notation");
      }
    }
    return { notationName, publicIdentifier, systemIdentifier, index: --i };
  }
  readIdentifierVal(xmlData, i, type) {
    let identifierVal = "";
    const startChar = xmlData[i];
    if (startChar !== '"' && startChar !== "'") {
      throw new Error(`Expected quoted string, found "${startChar}"`);
    }
    i++;
    const startIndex = i;
    while (i < xmlData.length && xmlData[i] !== startChar) {
      i++;
    }
    identifierVal = xmlData.substring(startIndex, i);
    if (xmlData[i] !== startChar) {
      throw new Error(`Unterminated ${type} value`);
    }
    i++;
    return [i, identifierVal];
  }
  readElementExp(xmlData, i) {
    i = skipWhitespace(xmlData, i);
    const startIndex = i;
    while (i < xmlData.length && !/\s/.test(xmlData[i])) {
      i++;
    }
    let elementName = xmlData.substring(startIndex, i);
    if (!this.suppressValidationErr && !qName(elementName, { xmlVersion: this.xmlVersion })) {
      throw new Error(`Invalid element name: "${elementName}"`);
    }
    i = skipWhitespace(xmlData, i);
    let contentModel = "";
    if (xmlData[i] === "E" && hasSeq(xmlData, "MPTY", i))
      i += 4;
    else if (xmlData[i] === "A" && hasSeq(xmlData, "NY", i))
      i += 2;
    else if (xmlData[i] === "(") {
      i++;
      const startIndex = i;
      while (i < xmlData.length && xmlData[i] !== ")") {
        i++;
      }
      contentModel = xmlData.substring(startIndex, i);
      if (xmlData[i] !== ")") {
        throw new Error("Unterminated content model");
      }
    } else if (!this.suppressValidationErr) {
      throw new Error(`Invalid Element Expression, found "${xmlData[i]}"`);
    }
    return {
      elementName,
      contentModel: contentModel.trim(),
      index: i
    };
  }
  readAttlistExp(xmlData, i) {
    i = skipWhitespace(xmlData, i);
    let startIndex = i;
    while (i < xmlData.length && !/\s/.test(xmlData[i])) {
      i++;
    }
    let elementName = xmlData.substring(startIndex, i);
    validateEntityName2(elementName, { xmlVersion: this.xmlVersion });
    i = skipWhitespace(xmlData, i);
    startIndex = i;
    while (i < xmlData.length && !/\s/.test(xmlData[i])) {
      i++;
    }
    let attributeName = xmlData.substring(startIndex, i);
    if (!validateEntityName2(attributeName, { xmlVersion: this.xmlVersion })) {
      throw new Error(`Invalid attribute name: "${attributeName}"`);
    }
    i = skipWhitespace(xmlData, i);
    let attributeType = "";
    if (xmlData.substring(i, i + 8).toUpperCase() === "NOTATION") {
      attributeType = "NOTATION";
      i += 8;
      i = skipWhitespace(xmlData, i);
      if (xmlData[i] !== "(") {
        throw new Error(`Expected '(', found "${xmlData[i]}"`);
      }
      i++;
      let allowedNotations = [];
      while (i < xmlData.length && xmlData[i] !== ")") {
        const startIndex = i;
        while (i < xmlData.length && xmlData[i] !== "|" && xmlData[i] !== ")") {
          i++;
        }
        let notation = xmlData.substring(startIndex, i);
        notation = notation.trim();
        if (!validateEntityName2(notation, { xmlVersion: this.xmlVersion })) {
          throw new Error(`Invalid notation name: "${notation}"`);
        }
        allowedNotations.push(notation);
        if (xmlData[i] === "|") {
          i++;
          i = skipWhitespace(xmlData, i);
        }
      }
      if (xmlData[i] !== ")") {
        throw new Error("Unterminated list of notations");
      }
      i++;
      attributeType += " (" + allowedNotations.join("|") + ")";
    } else {
      const startIndex = i;
      while (i < xmlData.length && !/\s/.test(xmlData[i])) {
        i++;
      }
      attributeType += xmlData.substring(startIndex, i);
      const validTypes = ["CDATA", "ID", "IDREF", "IDREFS", "ENTITY", "ENTITIES", "NMTOKEN", "NMTOKENS"];
      if (!this.suppressValidationErr && !validTypes.includes(attributeType.toUpperCase())) {
        throw new Error(`Invalid attribute type: "${attributeType}"`);
      }
    }
    i = skipWhitespace(xmlData, i);
    let defaultValue = "";
    if (xmlData.substring(i, i + 8).toUpperCase() === "#REQUIRED") {
      defaultValue = "#REQUIRED";
      i += 8;
    } else if (xmlData.substring(i, i + 7).toUpperCase() === "#IMPLIED") {
      defaultValue = "#IMPLIED";
      i += 7;
    } else {
      [i, defaultValue] = this.readIdentifierVal(xmlData, i, "ATTLIST");
    }
    return {
      elementName,
      attributeName,
      attributeType,
      defaultValue,
      index: i
    };
  }
}
var skipWhitespace = (data, index) => {
  while (index < data.length && /\s/.test(data[index])) {
    index++;
  }
  return index;
};
function hasSeq(data, seq, i) {
  for (let j = 0;j < seq.length; j++) {
    if (seq[j] !== data[i + j + 1])
      return false;
  }
  return true;
}
function validateEntityName2(name, xmlVersion) {
  if (qName(name, { xmlVersion }))
    return name;
  else
    throw new Error(`Invalid entity name ${name}`);
}

// node_modules/anynum/digitTable.js
var SCRIPT_ZEROS = [
  48,
  1632,
  1776,
  2406,
  2534,
  2662,
  2790,
  2918,
  3046,
  3174,
  3302,
  3430,
  3558,
  3664,
  3792,
  3872,
  4160,
  4240,
  6112,
  6160,
  6470,
  6608,
  6784,
  6800,
  6992,
  7088,
  7232,
  7248,
  65296,
  120782,
  120792,
  120802,
  120812,
  120822,
  66720,
  68912,
  69734,
  69872,
  69942,
  70096,
  70384,
  70736,
  70864,
  71248,
  71360,
  71472,
  71904,
  72016,
  72688,
  72784,
  73040,
  73120,
  73552,
  92768,
  92864,
  93008,
  123200,
  123632,
  124144,
  125264,
  130032
];
var NOT_DIGIT = 255;
var HIGH_MAP = new Map;
var LOW_MAX = 65535;
var LOW_MIN = 1632;
var TABLE_OFFSET = LOW_MIN;
var TABLE_SIZE = LOW_MAX - LOW_MIN + 1;
var TABLE = new Uint8Array(TABLE_SIZE).fill(NOT_DIGIT);
for (const zero of SCRIPT_ZEROS) {
  for (let d = 0;d < 10; d++) {
    const cp = zero + d;
    if (cp <= LOW_MAX) {
      TABLE[cp - TABLE_OFFSET] = d;
    } else {
      HIGH_MAP.set(cp, d);
    }
  }
}

// node_modules/anynum/anynum.js
var CHAR_0 = 48;
var CHAR_9 = 57;
var CHAR_MINUS = 45;
var MINUS_SET = new Set([8722, 65293, 65123]);
function anynum(str) {
  if (typeof str !== "string")
    return str;
  const len = str.length;
  if (len === 0)
    return str;
  let firstHit = -1;
  for (let i = 0;i < len; i++) {
    const cc = str.charCodeAt(i);
    if (cc >= CHAR_0 && cc <= CHAR_9 || cc === CHAR_MINUS)
      continue;
    if (cc < TABLE_OFFSET) {
      if (MINUS_SET.has(cc)) {
        firstHit = i;
        break;
      }
      continue;
    }
    if (cc >= 55296 && cc <= 56319) {
      if (i + 1 < len) {
        const low = str.charCodeAt(i + 1);
        if (low >= 56320 && low <= 57343) {
          const cp = 65536 + (cc - 55296 << 10) + (low - 56320);
          if (HIGH_MAP.has(cp)) {
            firstHit = i;
            break;
          }
        }
      }
      continue;
    }
    if (TABLE[cc - TABLE_OFFSET] !== NOT_DIGIT || MINUS_SET.has(cc)) {
      firstHit = i;
      break;
    }
  }
  if (firstHit === -1)
    return str;
  const chars = [];
  if (firstHit > 0)
    chars.push(str.slice(0, firstHit));
  for (let i = firstHit;i < len; i++) {
    const cc = str.charCodeAt(i);
    if (cc >= CHAR_0 && cc <= CHAR_9 || cc === CHAR_MINUS) {
      chars.push(str[i]);
      continue;
    }
    if (cc < TABLE_OFFSET) {
      chars.push(MINUS_SET.has(cc) ? "-" : str[i]);
      continue;
    }
    if (cc >= 55296 && cc <= 56319) {
      if (i + 1 < len) {
        const low = str.charCodeAt(i + 1);
        if (low >= 56320 && low <= 57343) {
          const cp = 65536 + (cc - 55296 << 10) + (low - 56320);
          const d = HIGH_MAP.get(cp);
          if (d !== undefined) {
            chars.push(String.fromCharCode(d + 48));
            i++;
            continue;
          }
        }
      }
      chars.push(str[i]);
      continue;
    }
    if (MINUS_SET.has(cc)) {
      chars.push("-");
      continue;
    }
    const d = TABLE[cc - TABLE_OFFSET];
    chars.push(d !== NOT_DIGIT ? String.fromCharCode(d + 48) : str[i]);
  }
  return chars.join("");
}
var anynum_default = anynum;

// node_modules/strnum/strnum.js
var hexRegex = /^[-+]?0x[a-fA-F0-9]+$/;
var binRegex = /^0b[01]+$/;
var octRegex = /^0o[0-7]+$/;
var numRegex = /^([\-\+])?(0*)([0-9]*(\.[0-9]*)?)$/;
var consider = {
  hex: true,
  binary: false,
  octal: false,
  leadingZeros: true,
  decimalPoint: ".",
  eNotation: true,
  infinity: "original",
  unicode: false
};
function toNumber(str, options = {}) {
  options = Object.assign({}, consider, options);
  if (!str || typeof str !== "string")
    return str;
  let trimmedStr = str.trim();
  if (trimmedStr.length === 0)
    return str;
  else if (options.skipLike !== undefined && options.skipLike.test(trimmedStr))
    return str;
  else if (trimmedStr === "0")
    return 0;
  if (options.unicode) {
    trimmedStr = anynum_default(trimmedStr);
    if (trimmedStr === "0")
      return 0;
  }
  if (options.hex && hexRegex.test(trimmedStr)) {
    return parse_int(trimmedStr, 16);
  } else if (options.binary && binRegex.test(trimmedStr)) {
    return parse_int(trimmedStr, 2);
  } else if (options.octal && octRegex.test(trimmedStr)) {
    return parse_int(trimmedStr, 8);
  } else if (!isFinite(trimmedStr)) {
    const num = Number(trimmedStr);
    if (Number.isNaN(num))
      return str;
    return handleInfinity(str, num, options);
  } else if (trimmedStr.includes("e") || trimmedStr.includes("E")) {
    return resolveEnotation(str, trimmedStr, options);
  } else {
    const match = numRegex.exec(trimmedStr);
    if (match) {
      const sign = match[1] || "";
      const leadingZeros = match[2];
      let numTrimmedByZeros = trimZeros(match[3]);
      const decimalAdjacentToLeadingZeros = sign ? trimmedStr[leadingZeros.length + 1] === "." : trimmedStr[leadingZeros.length] === ".";
      if (!options.leadingZeros && (leadingZeros.length > 1 || leadingZeros.length === 1 && !decimalAdjacentToLeadingZeros)) {
        return str;
      } else {
        const num = Number(trimmedStr);
        const parsedStr = String(num);
        if (num === 0)
          return num;
        if (parsedStr.search(/[eE]/) !== -1) {
          if (options.eNotation)
            return num;
          else
            return str;
        } else if (trimmedStr.indexOf(".") !== -1) {
          if (parsedStr === "0")
            return num;
          else if (parsedStr === numTrimmedByZeros)
            return num;
          else if (parsedStr === `${sign}${numTrimmedByZeros}`)
            return num;
          else
            return str;
        }
        let n = leadingZeros ? numTrimmedByZeros : trimmedStr;
        if (leadingZeros) {
          return n === parsedStr || sign + n === parsedStr ? num : str;
        } else {
          return n === parsedStr || n === sign + parsedStr ? num : str;
        }
      }
    } else {
      return str;
    }
  }
}
var eNotationRegx = /^([-+])?(0*)(\d*(\.\d*)?[eE][-\+]?\d+)$/;
function resolveEnotation(str, trimmedStr, options) {
  if (!options.eNotation)
    return str;
  const notation = trimmedStr.match(eNotationRegx);
  if (notation) {
    let sign = notation[1] || "";
    const eChar = notation[3].indexOf("e") === -1 ? "E" : "e";
    const leadingZeros = notation[2];
    const eAdjacentToLeadingZeros = sign ? trimmedStr[leadingZeros.length + 1] === eChar : trimmedStr[leadingZeros.length] === eChar;
    if (leadingZeros.length > 1 && eAdjacentToLeadingZeros)
      return str;
    else if (leadingZeros.length === 1 && (notation[3].startsWith(`.${eChar}`) || notation[3][0] === eChar)) {
      return Number(trimmedStr);
    } else if (leadingZeros.length > 0) {
      if (options.leadingZeros && !eAdjacentToLeadingZeros) {
        return Number(trimmedStr);
      } else
        return str;
    } else {
      return Number(trimmedStr);
    }
  } else {
    return str;
  }
}
function trimZeros(numStr) {
  if (numStr && numStr.indexOf(".") !== -1) {
    let end = numStr.length;
    while (end > 0 && numStr.charCodeAt(end - 1) === 48)
      end--;
    numStr = numStr.slice(0, end);
    if (numStr === ".")
      numStr = "0";
    else if (numStr[0] === ".")
      numStr = "0" + numStr;
    else if (numStr[numStr.length - 1] === ".")
      numStr = numStr.substring(0, numStr.length - 1);
    return numStr;
  }
  return numStr;
}
function parse_int(numStr, base) {
  const str = numStr.trim();
  if (base === 2 || base === 8)
    numStr = str.substring(2);
  if (parseInt)
    return parseInt(numStr, base);
  else if (Number.parseInt)
    return Number.parseInt(numStr, base);
  else if (window && window.parseInt)
    return window.parseInt(numStr, base);
  else
    throw new Error("parseInt, Number.parseInt, window.parseInt are not supported");
}
function handleInfinity(str, num, options) {
  const isPositive = num === Infinity;
  switch (options.infinity.toLowerCase()) {
    case "null":
      return null;
    case "infinity":
      return num;
    case "string":
      return isPositive ? "Infinity" : "-Infinity";
    case "original":
    default:
      return str;
  }
}

// node_modules/fast-xml-parser/src/ignoreAttributes.js
function getIgnoreAttributesFn(ignoreAttributes) {
  if (typeof ignoreAttributes === "function") {
    return ignoreAttributes;
  }
  if (Array.isArray(ignoreAttributes)) {
    return (attrName) => {
      for (const pattern of ignoreAttributes) {
        if (typeof pattern === "string" && attrName === pattern) {
          return true;
        }
        if (pattern instanceof RegExp && pattern.test(attrName)) {
          return true;
        }
      }
    };
  }
  return () => false;
}

// node_modules/path-expression-matcher/src/Expression.js
class Expression {
  constructor(pattern, options = {}, data) {
    this.pattern = pattern;
    this.separator = options.separator || ".";
    this.segments = this._parse(pattern);
    this.data = data;
    this._hasDeepWildcard = this.segments.some((seg) => seg.type === "deep-wildcard");
    this._hasAttributeCondition = this.segments.some((seg) => seg.attrName !== undefined);
    this._hasPositionSelector = this.segments.some((seg) => seg.position !== undefined);
  }
  _parse(pattern) {
    const segments = [];
    let i = 0;
    let currentPart = "";
    while (i < pattern.length) {
      if (pattern[i] === this.separator) {
        if (i + 1 < pattern.length && pattern[i + 1] === this.separator) {
          if (currentPart.trim()) {
            segments.push(this._parseSegment(currentPart.trim()));
            currentPart = "";
          }
          segments.push({ type: "deep-wildcard" });
          i += 2;
        } else {
          if (currentPart.trim()) {
            segments.push(this._parseSegment(currentPart.trim()));
          }
          currentPart = "";
          i++;
        }
      } else {
        currentPart += pattern[i];
        i++;
      }
    }
    if (currentPart.trim()) {
      segments.push(this._parseSegment(currentPart.trim()));
    }
    return segments;
  }
  _parseSegment(part) {
    const segment = { type: "tag" };
    let bracketContent = null;
    let withoutBrackets = part;
    const bracketMatch = part.match(/^([^\[]+)(\[[^\]]*\])(.*)$/);
    if (bracketMatch) {
      withoutBrackets = bracketMatch[1] + bracketMatch[3];
      if (bracketMatch[2]) {
        const content = bracketMatch[2].slice(1, -1);
        if (content) {
          bracketContent = content;
        }
      }
    }
    let namespace = undefined;
    let tagAndPosition = withoutBrackets;
    if (withoutBrackets.includes("::")) {
      const nsIndex = withoutBrackets.indexOf("::");
      namespace = withoutBrackets.substring(0, nsIndex).trim();
      tagAndPosition = withoutBrackets.substring(nsIndex + 2).trim();
      if (!namespace) {
        throw new Error(`Invalid namespace in pattern: ${part}`);
      }
    }
    let tag = undefined;
    let positionMatch = null;
    if (tagAndPosition.includes(":")) {
      const colonIndex = tagAndPosition.lastIndexOf(":");
      const tagPart = tagAndPosition.substring(0, colonIndex).trim();
      const posPart = tagAndPosition.substring(colonIndex + 1).trim();
      const isPositionKeyword = ["first", "last", "odd", "even"].includes(posPart) || /^nth\(\d+\)$/.test(posPart);
      if (isPositionKeyword) {
        tag = tagPart;
        positionMatch = posPart;
      } else {
        tag = tagAndPosition;
      }
    } else {
      tag = tagAndPosition;
    }
    if (!tag) {
      throw new Error(`Invalid segment pattern: ${part}`);
    }
    segment.tag = tag;
    if (namespace) {
      segment.namespace = namespace;
    }
    if (bracketContent) {
      if (bracketContent.includes("=")) {
        const eqIndex = bracketContent.indexOf("=");
        segment.attrName = bracketContent.substring(0, eqIndex).trim();
        segment.attrValue = bracketContent.substring(eqIndex + 1).trim();
      } else {
        segment.attrName = bracketContent.trim();
      }
    }
    if (positionMatch) {
      const nthMatch = positionMatch.match(/^nth\((\d+)\)$/);
      if (nthMatch) {
        segment.position = "nth";
        segment.positionValue = parseInt(nthMatch[1], 10);
      } else {
        segment.position = positionMatch;
      }
    }
    return segment;
  }
  get length() {
    return this.segments.length;
  }
  hasDeepWildcard() {
    return this._hasDeepWildcard;
  }
  hasAttributeCondition() {
    return this._hasAttributeCondition;
  }
  hasPositionSelector() {
    return this._hasPositionSelector;
  }
  toString() {
    return this.pattern;
  }
}

// node_modules/path-expression-matcher/src/ExpressionSet.js
class ExpressionSet {
  constructor() {
    this._byDepthAndTag = new Map;
    this._wildcardByDepth = new Map;
    this._deepWildcards = [];
    this._deepByTerminalTag = new Map;
    this._patterns = new Set;
    this._sealed = false;
  }
  add(expression) {
    if (this._sealed) {
      throw new TypeError("ExpressionSet is sealed. Create a new ExpressionSet to add more expressions.");
    }
    if (this._patterns.has(expression.pattern))
      return this;
    this._patterns.add(expression.pattern);
    if (expression.hasDeepWildcard()) {
      const lastSeg = expression.segments[expression.segments.length - 1];
      if (lastSeg && lastSeg.type !== "deep-wildcard" && lastSeg.tag !== "*") {
        const tag = lastSeg.tag;
        if (!this._deepByTerminalTag.has(tag))
          this._deepByTerminalTag.set(tag, []);
        this._deepByTerminalTag.get(tag).push(expression);
      } else {
        this._deepWildcards.push(expression);
      }
      return this;
    }
    const depth = expression.length;
    const lastSeg = expression.segments[expression.segments.length - 1];
    const tag = lastSeg?.tag;
    if (!tag || tag === "*") {
      if (!this._wildcardByDepth.has(depth))
        this._wildcardByDepth.set(depth, []);
      this._wildcardByDepth.get(depth).push(expression);
    } else {
      const key = `${depth}:${tag}`;
      if (!this._byDepthAndTag.has(key))
        this._byDepthAndTag.set(key, []);
      this._byDepthAndTag.get(key).push(expression);
    }
    return this;
  }
  addAll(expressions) {
    for (const expr of expressions)
      this.add(expr);
    return this;
  }
  has(expression) {
    return this._patterns.has(expression.pattern);
  }
  get size() {
    return this._patterns.size;
  }
  seal() {
    this._sealed = true;
    return this;
  }
  get isSealed() {
    return this._sealed;
  }
  matchesAny(matcher) {
    return this.findMatch(matcher) !== null;
  }
  findMatch(matcher) {
    const depth = matcher.getDepth();
    const tag = matcher.getCurrentTag();
    const exactKey = `${depth}:${tag}`;
    const exactBucket = this._byDepthAndTag.get(exactKey);
    if (exactBucket) {
      for (let i = 0;i < exactBucket.length; i++) {
        if (matcher.matches(exactBucket[i]))
          return exactBucket[i];
      }
    }
    const wildcardBucket = this._wildcardByDepth.get(depth);
    if (wildcardBucket) {
      for (let i = 0;i < wildcardBucket.length; i++) {
        if (matcher.matches(wildcardBucket[i]))
          return wildcardBucket[i];
      }
    }
    const deepBucket = this._deepByTerminalTag.get(tag);
    if (deepBucket) {
      for (let i = 0;i < deepBucket.length; i++) {
        if (matcher.matches(deepBucket[i]))
          return deepBucket[i];
      }
    }
    for (let i = 0;i < this._deepWildcards.length; i++) {
      if (matcher.matches(this._deepWildcards[i]))
        return this._deepWildcards[i];
    }
    return null;
  }
}

// node_modules/path-expression-matcher/src/Matcher.js
class MatcherView {
  constructor(matcher) {
    this._matcher = matcher;
  }
  get separator() {
    return this._matcher.separator;
  }
  getCurrentTag() {
    const path = this._matcher.path;
    return path.length > 0 ? path[path.length - 1].tag : undefined;
  }
  getCurrentNamespace() {
    const path = this._matcher.path;
    return path.length > 0 ? path[path.length - 1].namespace : undefined;
  }
  getAttrValue(attrName) {
    const path = this._matcher.path;
    if (path.length === 0)
      return;
    return path[path.length - 1].values?.[attrName];
  }
  hasAttr(attrName) {
    const path = this._matcher.path;
    if (path.length === 0)
      return false;
    const current = path[path.length - 1];
    return current.values !== undefined && attrName in current.values;
  }
  getAnyParentAttr(attrName) {
    return this._matcher.getAnyParentAttr(attrName);
  }
  hasAnyParentAttr(attrName) {
    return this._matcher.hasAnyParentAttr(attrName);
  }
  getPosition() {
    const path = this._matcher.path;
    if (path.length === 0)
      return -1;
    return path[path.length - 1].position ?? 0;
  }
  getCounter() {
    const path = this._matcher.path;
    if (path.length === 0)
      return -1;
    return path[path.length - 1].counter ?? 0;
  }
  getIndex() {
    return this.getPosition();
  }
  getDepth() {
    return this._matcher.path.length;
  }
  toString(separator, includeNamespace = true) {
    return this._matcher.toString(separator, includeNamespace);
  }
  toArray() {
    return this._matcher.path.map((n) => n.tag);
  }
  matches(expression) {
    return this._matcher.matches(expression);
  }
  matchesAny(exprSet) {
    return exprSet.matchesAny(this._matcher);
  }
}

class Matcher {
  constructor(options = {}) {
    this.separator = options.separator || ".";
    this.path = [];
    this.siblingStacks = [];
    this._pathStringCache = null;
    this._view = new MatcherView(this);
    this._keptAttrs = [];
  }
  push(tagName, attrValues = null, namespace = null, options = null) {
    this._pathStringCache = null;
    if (this.path.length > 0) {
      this.path[this.path.length - 1].values = undefined;
    }
    const currentLevel = this.path.length;
    let level = this.siblingStacks[currentLevel];
    if (!level) {
      level = { counts: new Map, total: 0 };
      this.siblingStacks[currentLevel] = level;
    }
    const siblingKey = namespace ? `${namespace}:${tagName}` : tagName;
    const counter = level.counts.get(siblingKey) || 0;
    const position = level.total;
    level.counts.set(siblingKey, counter + 1);
    level.total++;
    const node = {
      tag: tagName,
      position,
      counter
    };
    if (namespace !== null && namespace !== undefined) {
      node.namespace = namespace;
    }
    if (attrValues !== null && attrValues !== undefined) {
      node.values = attrValues;
    }
    this.path.push(node);
    const depth = this.path.length;
    const keep = options !== null ? options.keep : null;
    if (keep !== null && keep !== undefined && keep.length > 0 && attrValues) {
      for (let i = 0;i < keep.length; i++) {
        const name = keep[i];
        if (attrValues[name] !== undefined) {
          this._keptAttrs.push({ depth, name, value: attrValues[name] });
        }
      }
    }
  }
  pop() {
    if (this.path.length === 0)
      return;
    this._pathStringCache = null;
    const node = this.path.pop();
    if (this.siblingStacks.length > this.path.length + 1) {
      this.siblingStacks.length = this.path.length + 1;
    }
    const poppedDepth = this.path.length + 1;
    while (this._keptAttrs.length > 0 && this._keptAttrs[this._keptAttrs.length - 1].depth >= poppedDepth) {
      this._keptAttrs.pop();
    }
    return node;
  }
  updateCurrent(attrValues) {
    if (this.path.length > 0) {
      const current = this.path[this.path.length - 1];
      if (attrValues !== null && attrValues !== undefined) {
        current.values = attrValues;
      }
    }
  }
  getCurrentTag() {
    return this.path.length > 0 ? this.path[this.path.length - 1].tag : undefined;
  }
  getCurrentNamespace() {
    return this.path.length > 0 ? this.path[this.path.length - 1].namespace : undefined;
  }
  getAttrValue(attrName) {
    if (this.path.length === 0)
      return;
    return this.path[this.path.length - 1].values?.[attrName];
  }
  hasAttr(attrName) {
    if (this.path.length === 0)
      return false;
    const current = this.path[this.path.length - 1];
    return current.values !== undefined && attrName in current.values;
  }
  getAnyParentAttr(attrName) {
    const kept = this._keptAttrs;
    for (let i = kept.length - 1;i >= 0; i--) {
      if (kept[i].name === attrName)
        return kept[i].value;
    }
    return;
  }
  hasAnyParentAttr(attrName) {
    const kept = this._keptAttrs;
    for (let i = kept.length - 1;i >= 0; i--) {
      if (kept[i].name === attrName)
        return true;
    }
    return false;
  }
  getPosition() {
    if (this.path.length === 0)
      return -1;
    return this.path[this.path.length - 1].position ?? 0;
  }
  getCounter() {
    if (this.path.length === 0)
      return -1;
    return this.path[this.path.length - 1].counter ?? 0;
  }
  getIndex() {
    return this.getPosition();
  }
  getDepth() {
    return this.path.length;
  }
  toString(separator, includeNamespace = true) {
    const sep = separator || this.separator;
    const isDefault = sep === this.separator && includeNamespace === true;
    if (isDefault) {
      if (this._pathStringCache !== null) {
        return this._pathStringCache;
      }
      const result = this.path.map((n) => n.namespace ? `${n.namespace}:${n.tag}` : n.tag).join(sep);
      this._pathStringCache = result;
      return result;
    }
    return this.path.map((n) => includeNamespace && n.namespace ? `${n.namespace}:${n.tag}` : n.tag).join(sep);
  }
  toArray() {
    return this.path.map((n) => n.tag);
  }
  reset() {
    this._pathStringCache = null;
    this.path = [];
    this.siblingStacks = [];
    this._keptAttrs = [];
  }
  matches(expression) {
    const segments = expression.segments;
    if (segments.length === 0) {
      return false;
    }
    if (expression.hasDeepWildcard()) {
      return this._matchWithDeepWildcard(segments);
    }
    return this._matchSimple(segments);
  }
  _matchSimple(segments) {
    if (this.path.length !== segments.length) {
      return false;
    }
    for (let i = 0;i < segments.length; i++) {
      if (!this._matchSegment(segments[i], this.path[i], i === this.path.length - 1)) {
        return false;
      }
    }
    return true;
  }
  _matchWithDeepWildcard(segments) {
    let pathIdx = this.path.length - 1;
    let segIdx = segments.length - 1;
    while (segIdx >= 0 && pathIdx >= 0) {
      const segment = segments[segIdx];
      if (segment.type === "deep-wildcard") {
        segIdx--;
        if (segIdx < 0) {
          return true;
        }
        const nextSeg = segments[segIdx];
        let found = false;
        for (let i = pathIdx;i >= 0; i--) {
          if (this._matchSegment(nextSeg, this.path[i], i === this.path.length - 1)) {
            pathIdx = i - 1;
            segIdx--;
            found = true;
            break;
          }
        }
        if (!found) {
          return false;
        }
      } else {
        if (!this._matchSegment(segment, this.path[pathIdx], pathIdx === this.path.length - 1)) {
          return false;
        }
        pathIdx--;
        segIdx--;
      }
    }
    return segIdx < 0;
  }
  _matchSegment(segment, node, isCurrentNode) {
    if (segment.tag !== "*" && segment.tag !== node.tag) {
      return false;
    }
    if (segment.namespace !== undefined) {
      if (segment.namespace !== "*" && segment.namespace !== node.namespace) {
        return false;
      }
    }
    if (segment.attrName !== undefined) {
      if (!isCurrentNode) {
        return false;
      }
      if (!node.values || !(segment.attrName in node.values)) {
        return false;
      }
      if (segment.attrValue !== undefined) {
        if (String(node.values[segment.attrName]) !== String(segment.attrValue)) {
          return false;
        }
      }
    }
    if (segment.position !== undefined) {
      if (!isCurrentNode) {
        return false;
      }
      const counter = node.counter ?? 0;
      if (segment.position === "first" && counter !== 0) {
        return false;
      } else if (segment.position === "odd" && counter % 2 !== 1) {
        return false;
      } else if (segment.position === "even" && counter % 2 !== 0) {
        return false;
      } else if (segment.position === "nth" && counter !== segment.positionValue) {
        return false;
      }
    }
    return true;
  }
  matchesAny(exprSet) {
    return exprSet.matchesAny(this);
  }
  snapshot() {
    return {
      path: this.path.map((node) => ({ ...node })),
      siblingStacks: this.siblingStacks.map((level) => level ? { counts: new Map(level.counts), total: level.total } : level),
      keptAttrs: this._keptAttrs.map((entry) => ({ ...entry }))
    };
  }
  restore(snapshot) {
    this._pathStringCache = null;
    this.path = snapshot.path.map((node) => ({ ...node }));
    this.siblingStacks = snapshot.siblingStacks.map((level) => level ? { counts: new Map(level.counts), total: level.total } : level);
    this._keptAttrs = (snapshot.keptAttrs || []).map((entry) => ({ ...entry }));
  }
  readOnly() {
    return this._view;
  }
}

// node_modules/is-unsafe/src/contexts/html.js
var HTML_PATTERNS = [
  {
    id: "html-script-open",
    description: "<script opening tag",
    pattern: /<script[\s>/]/i
  },
  {
    id: "html-script-close",
    description: "</script closing tag",
    pattern: /<\/script[\s>]/i
  },
  {
    id: "html-javascript-protocol",
    description: "javascript: URI scheme (with optional whitespace/encoding)",
    pattern: /j[\t\n\r ]*a[\t\n\r ]*v[\t\n\r ]*a[\t\n\r ]*s[\t\n\r ]*c[\t\n\r ]*r[\t\n\r ]*i[\t\n\r ]*p[\t\n\r ]*t[\t\n\r ]*:/i
  },
  {
    id: "html-vbscript-protocol",
    description: "vbscript: URI scheme",
    pattern: /vbscript[\t\n\r ]*:/i
  },
  {
    id: "html-data-html",
    description: "data:text/html URI — can execute scripts in browsers",
    pattern: /data[\t\n\r ]*:[\t\n\r ]*text\/html/i
  },
  {
    id: "html-data-xhtml",
    description: "data:application/xhtml+xml URI",
    pattern: /data[\t\n\r ]*:[\t\n\r ]*application\/xhtml/i
  },
  {
    id: "html-data-svg",
    description: "data:image/svg+xml URI — can execute scripts",
    pattern: /data[\t\n\r ]*:[\t\n\r ]*image\/svg\+xml/i
  },
  {
    id: "html-inline-event-handler",
    description: "Inline event handler attributes: onclick=, onerror=, onload=, etc.",
    pattern: /\bon\w{1,30}\s*=/i
  },
  {
    id: "html-entity-obfuscated-script",
    description: "HTML-entity-encoded <script (e.g. &#x3C;script or &lt;script)",
    pattern: /(?:&#x0*3[Cc];?|&#0*60;?|&lt;)\s*script/i
  },
  {
    id: "html-entity-obfuscated-javascript",
    description: 'HTML-entity-encoded javascript: (partial — catches common &#106; or &#x6a; for "j")',
    pattern: /(?:&#x0*6[Aa];?|&#0*106;?)\s*(?:&#x0*61;?|a)[\s\S]{0,80}script\s*:/i
  },
  {
    id: "html-style-expression",
    description: "CSS expression() — IE-era code execution in style attributes",
    pattern: /style[\s\S]{0,20}expression\s*\(/i
  },
  {
    id: "html-object-embed",
    description: "<object or <embed tags that can load active content",
    pattern: /<(?:object|embed)[\s>/]/i
  },
  {
    id: "html-base-tag",
    description: "<base href= — can hijack all relative URLs on a page",
    pattern: /<base[\s>]/i
  },
  {
    id: "html-meta-refresh",
    description: '<meta http-equiv="refresh" — can redirect users',
    pattern: /<meta[\s\S]{0,40}http-equiv[\s\S]{0,20}refresh/i
  },
  {
    id: "html-srcdoc",
    description: "srcdoc= attribute on iframes — embeds HTML that can run scripts",
    pattern: /srcdoc\s*=/i
  },
  {
    id: "html-iframe",
    description: "<iframe tag",
    pattern: /<iframe[\s>/]/i
  },
  {
    id: "html-form",
    description: "<form tag — can be used for phishing / credential harvesting injection",
    pattern: /<form[\s>/]/i
  }
];
var html_default = HTML_PATTERNS;
// node_modules/is-unsafe/src/contexts/xml.js
var XML_PATTERNS = [
  {
    id: "xml-cdata-injection",
    description: "CDATA section injection: <![CDATA[ breaks out of text node context",
    pattern: /<!\[CDATA\[/i
  },
  {
    id: "xml-cdata-close",
    description: "CDATA close sequence: ]]> can terminate an enclosing CDATA section",
    pattern: /\]\]>/
  },
  {
    id: "xml-processing-instruction",
    description: "XML processing instruction: <?xml-stylesheet or <?php etc.",
    pattern: /<\?(?:xml[\- ]|php|asp)/i
  },
  {
    id: "xml-doctype-injection",
    description: "DOCTYPE declaration embedded in content — can define entities",
    pattern: /<!DOCTYPE(?:[\s[]|$)/i
  },
  {
    id: "xml-entity-system",
    description: "SYSTEM keyword — used in external entity declarations (XXE)",
    pattern: /\bSYSTEM\s+["']/i
  },
  {
    id: "xml-entity-public",
    description: "PUBLIC keyword — used in external entity declarations (XXE)",
    pattern: /\bPUBLIC\s+["']/i
  },
  {
    id: "xml-entity-declaration",
    description: "<!ENTITY declaration — defines entities, potential XXE or entity expansion",
    pattern: /<!ENTITY[\s%]/i
  },
  {
    id: "xml-billion-laughs",
    description: "Entity reference chaining / billion laughs: repeated &eX; style references",
    pattern: /(?:&\w{1,20};){3,}/
  },
  {
    id: "xml-namespace-confusion",
    description: "xmlns: attribute injection — can redefine namespaces to confuse parsers",
    pattern: /\bxmlns(?::\w{1,40})?\s*=/i
  },
  {
    id: "xml-comment-injection",
    description: "<!-- comment injection — can hide content from some parsers",
    pattern: /<!--/
  },
  {
    id: "xml-comment-close",
    description: "--> closes an enclosing XML comment",
    pattern: /-->/
  },
  {
    id: "xml-pi-close",
    description: "?> closes an enclosing processing instruction",
    pattern: /\?>/
  }
];
var xml_default = XML_PATTERNS;
// node_modules/is-unsafe/src/contexts/svg.js
var SVG_PATTERNS = [
  {
    id: "svg-script-element",
    description: "<script element inside SVG executes JavaScript",
    pattern: /<script[\s>/]/i
  },
  {
    id: "svg-xlink-href-javascript",
    description: "xlink:href with javascript: — classic SVG XSS via <a> or <use>",
    pattern: /xlink\s*:\s*href\s*=\s*["']?\s*javascript\s*:/i
  },
  {
    id: "svg-href-javascript",
    description: "href= with javascript: in SVG context (<a>, <animate>, etc.)",
    pattern: /href\s*=\s*["']?\s*javascript\s*:/i
  },
  {
    id: "svg-foreignobject",
    description: "<foreignObject embeds HTML inside SVG — can execute scripts",
    pattern: /<foreignObject[\s>/]/i
  },
  {
    id: "svg-use-external",
    description: "<use xlink:href or href pointing to external resource (non-fragment URL)",
    pattern: /<use[\s\S]{0,60}(?:xlink\s*:\s*)?href\s*=\s*(?:["'][^#]|[^"'#\s>])/i
  },
  {
    id: "svg-animate-href",
    description: '<animate attributeName="href" — can dynamically change href to javascript:',
    pattern: /<animate[\s\S]{0,80}attributeName\s*=\s*["'][\s]*href["']/i
  },
  {
    id: "svg-animate-xlinkhref",
    description: '<animate attributeName="xlink:href"',
    pattern: /<animate[\s\S]{0,80}attributeName\s*=\s*["'][\s]*xlink\s*:\s*href["']/i
  },
  {
    id: "svg-set-javascript",
    description: '<set to="javascript:..." — sets an attribute to a javascript: URI',
    pattern: /<set[\s\S]{0,80}to\s*=\s*["']?\s*javascript\s*:/i
  },
  {
    id: "svg-event-handler",
    description: "SVG-specific event handler attributes: onload=, onerror=, onactivate=, etc.",
    pattern: /\bon(?:load|error|activate|begin|end|repeat|focus|blur|click|mouse\w{1,20}|key\w{1,20})\s*=/i
  },
  {
    id: "svg-handler-generic",
    description: "Generic on* handler catch-all for SVG attributes",
    pattern: /\bon\w{1,30}\s*=/i
  },
  {
    id: "svg-filter-feimage",
    description: "<feImage href= — filter primitive that can load external resources",
    pattern: /<feImage[\s\S]{0,80}(?:xlink\s*:\s*)?href\s*=/i
  },
  {
    id: "svg-image-external",
    description: "<image xlink:href with http/https or javascript protocol",
    pattern: /<image[\s\S]{0,80}(?:xlink\s*:\s*)?href\s*=\s*["']?\s*(?:https?|javascript)\s*:/i
  },
  {
    id: "svg-style-javascript",
    description: "style= attribute containing javascript: (e.g. background:url(javascript:...))",
    pattern: /style\s*=[\s\S]{0,60}javascript\s*:/i
  }
];
var svg_default = SVG_PATTERNS;

// node_modules/is-unsafe/src/contexts/sql.js
var SQL_PATTERNS = [
  {
    id: "sql-block-comment-open",
    description: "SQL block comment open: /* ... */ — unusual in legitimate user text",
    pattern: /\/\*/
  },
  {
    id: "sql-union-select",
    description: "UNION SELECT — most common SQL injection aggregation attack",
    pattern: /\bUNION\s{1,20}(?:ALL\s{1,20})?SELECT\b/i
  },
  {
    id: "sql-drop-table",
    description: "DROP TABLE — destructive DDL injection",
    pattern: /\bDROP\s{1,20}TABLE\b/i
  },
  {
    id: "sql-drop-database",
    description: "DROP DATABASE — destructive DDL injection",
    pattern: /\bDROP\s{1,20}DATABASE\b/i
  },
  {
    id: "sql-insert-into",
    description: "INSERT INTO — data injection",
    pattern: /\bINSERT\s{1,20}INTO\b/i
  },
  {
    id: "sql-delete-from",
    description: "DELETE FROM — data deletion injection",
    pattern: /\bDELETE\s{1,20}FROM\b/i
  },
  {
    id: "sql-update-set",
    description: "UPDATE ... SET — data modification injection",
    pattern: /\bUPDATE\b[\s\S]{1,60}\bSET\b/i
  },
  {
    id: "sql-exec-xp",
    description: "EXEC xp_ — MSSQL extended stored procedure execution",
    pattern: /\bEXEC(?:UTE)?\s{1,20}xp_/i
  },
  {
    id: "sql-tautology-string",
    description: `Classic string tautology: ' OR '1'='1 or " OR "1"="1"`,
    pattern: /'\s{0,10}OR\s{0,10}'[^']{0,20}'\s*=\s*'[^']{0,20}/i
  },
  {
    id: "sql-tautology-numeric",
    description: "Numeric tautology: OR 1=1",
    pattern: /\bOR\s{1,10}1\s*=\s*1\b/i
  },
  {
    id: "sql-always-true-zero",
    description: "Numeric tautology: OR 0=0",
    pattern: /\bOR\s{1,10}0\s*=\s*0\b/i
  },
  {
    id: "sql-sleep-benchmark",
    description: "Time-based blind injection: SLEEP() or BENCHMARK()",
    pattern: /\b(?:SLEEP|BENCHMARK)\s*\(/i
  },
  {
    id: "sql-waitfor-delay",
    description: "MSSQL time-based blind injection: WAITFOR DELAY",
    pattern: /\bWAITFOR\s{1,20}DELAY\b/i
  },
  {
    id: "sql-char-function",
    description: "CHAR() function — used to obfuscate injected strings",
    pattern: /\bCHAR\s*\(\s*\d{1,3}/i
  },
  {
    id: "sql-information-schema",
    description: "INFORMATION_SCHEMA — reconnaissance query for table/column enumeration",
    pattern: /\bINFORMATION_SCHEMA\b/i
  }
];
var sql_default = SQL_PATTERNS;

// node_modules/is-unsafe/src/contexts/shell.js
var SHELL_PATTERNS = [
  {
    id: "shell-path-traversal-unix",
    description: "Unix path traversal: ../  — climbing the directory tree",
    pattern: /\.\.\//
  },
  {
    id: "shell-path-traversal-windows",
    description: "Windows path traversal: ..\\ — climbing the directory tree",
    pattern: /\.\.\\/
  },
  {
    id: "shell-path-traversal-encoded",
    description: "URL-encoded path traversal: %2e%2e or %2f variants",
    pattern: /%2e%2e|%2f\.\.|\.\.%2f/i
  },
  {
    id: "shell-null-byte",
    description: "Null byte injection: \\x00 or %00 — truncates strings in C-backed functions",
    pattern: /\x00|%00/
  },
  {
    id: "shell-semicolon",
    description: "Semicolon command separator: cmd1; cmd2",
    pattern: /;/
  },
  {
    id: "shell-pipe",
    description: "Pipe operator: cmd1 | cmd2",
    pattern: /\|/
  },
  {
    id: "shell-and-operator",
    description: "AND operator: cmd1 && cmd2",
    pattern: /&&/
  },
  {
    id: "shell-or-operator",
    description: "OR operator: cmd1 || cmd2",
    pattern: /\|\|/
  },
  {
    id: "shell-backtick",
    description: "Backtick command substitution: `cmd`",
    pattern: /`/
  },
  {
    id: "shell-dollar-paren",
    description: "Dollar-paren command substitution: $(cmd)",
    pattern: /\$\(/
  },
  {
    id: "shell-dollar-brace",
    description: "Dollar-brace variable expansion: ${var} — can be abused for injection",
    pattern: /\$\{/
  },
  {
    id: "shell-redirect-out",
    description: "Output redirection: cmd > file or cmd >> file",
    pattern: />{1,2}/
  },
  {
    id: "shell-redirect-in",
    description: "Input redirection: cmd < file",
    pattern: /</
  },
  {
    id: "shell-newline-injection",
    description: "Newline injection: \\n or \\r — can inject new shell commands",
    pattern: /[\n\r]/
  },
  {
    id: "shell-glob-star",
    description: "Glob expansion: * or ? — can expand to unintended files",
    pattern: /[/\\][*?]/
  },
  {
    id: "shell-absolute-root",
    description: "Absolute root path injection: string starting with / or \\ (Windows UNC)",
    pattern: /^(?:\/|\\\\)/
  },
  {
    id: "shell-windows-drive",
    description: "Windows drive letter path injection: C:\\ or D:/",
    pattern: /^[a-zA-Z]:[/\\]/
  },
  {
    id: "shell-curl-wget",
    description: "curl/wget with URL or flags — can exfiltrate data or download payloads",
    pattern: /\b(?:curl|wget)\s+(?:https?:\/\/|ftp:\/\/|-)/i
  }
];
var shell_default = SHELL_PATTERNS;

// node_modules/is-unsafe/src/contexts/redos.js
var REDOS_PATTERNS = [
  {
    id: "redos-nested-quantifier-plus",
    description: "Nested + quantifier inside a group with outer quantifier: (a+)+, (.+b)*, etc.",
    pattern: /\([^)]*\+[^)]*\)[+*]/
  },
  {
    id: "redos-nested-quantifier-star",
    description: "Nested * quantifier: (a*)* or (a*)+ — catastrophic backtracking",
    pattern: /\([^)]*\*[^)]*\)[*+]/
  },
  {
    id: "redos-nested-groups",
    description: "Doubly nested quantified groups: ((a+)+) — guaranteed catastrophic",
    pattern: /\(\([^)]{0,40}\)[+*]\)[+*]/
  },
  {
    id: "redos-alternation-overlap",
    description: "Overlapping alternation under quantifier: (a|a)+ — ambiguous NFA paths",
    pattern: /\(([^|()]{1,20})\|(?:\1)(?:\|[^|()]{1,20}){0,5}\)[+*?]{1,2}/
  },
  {
    id: "redos-star-plus-concat",
    description: "(x*x)+ pattern — triggers super-linear backtracking",
    pattern: /\([^)]{0,10}\*[^)]{0,10}\)[+*]/
  },
  {
    id: "redos-dot-star-greedy",
    description: "(.*){n,} or (.+){n,} — repeated greedy dot quantifiers",
    pattern: /\(\.[*+]\)\{?\d/
  },
  {
    id: "redos-large-repetition",
    description: "Very large fixed or range repetition count {1000,} or {1000,n} — denial of service via backtracking",
    pattern: /\{\d{4,}(?:,\d*)?\}/
  },
  {
    id: "redos-catastrophic-alternation",
    description: "Long alternation with many similar branches — polynomial backtracking risk",
    pattern: /\([^)]{0,200}(?:\|[^|)]{0,50}){9,}\)/
  }
];
var redos_default = REDOS_PATTERNS;

// node_modules/is-unsafe/src/contexts/nosql.js
var sep = `["'\\s]*:`;
var NOSQL_PATTERNS = [
  {
    id: "nosql-where-operator",
    description: "$where — executes arbitrary JavaScript server-side in MongoDB",
    pattern: new RegExp(`\\$where${sep}`, "i")
  },
  {
    id: "nosql-ne-operator",
    description: '$ne — "not equal" operator used to bypass equality checks',
    pattern: new RegExp(`\\$ne${sep}`, "i")
  },
  {
    id: "nosql-gt-operator",
    description: '$gt — "greater than" used to bypass password/value checks',
    pattern: new RegExp(`\\$gte?${sep}`, "i")
  },
  {
    id: "nosql-lt-operator",
    description: '$lt / $lte — "less than" bypass variants',
    pattern: new RegExp(`\\$lte?${sep}`, "i")
  },
  {
    id: "nosql-regex-operator",
    description: "$regex — can be used to extract data character by character (blind injection)",
    pattern: new RegExp(`\\$regex${sep}`, "i")
  },
  {
    id: "nosql-or-operator",
    description: "$or — logical OR; used to create always-true conditions",
    pattern: new RegExp(`\\$or${sep}\\s*\\[`, "i")
  },
  {
    id: "nosql-and-operator",
    description: "$and — logical AND operator injection",
    pattern: new RegExp(`\\$and${sep}\\s*\\[`, "i")
  },
  {
    id: "nosql-nor-operator",
    description: "$nor — logical NOR operator injection",
    pattern: new RegExp(`\\$nor${sep}\\s*\\[`, "i")
  },
  {
    id: "nosql-exists-operator",
    description: "$exists — can enumerate fields to determine schema",
    pattern: new RegExp(`\\$exists${sep}`, "i")
  },
  {
    id: "nosql-in-operator",
    description: "$in — matches any value in a list; can enumerate values",
    pattern: new RegExp(`\\$in${sep}\\s*\\[`, "i")
  },
  {
    id: "nosql-expr-operator",
    description: "$expr — allows aggregation expressions in queries (MongoDB 3.6+)",
    pattern: new RegExp(`\\$expr${sep}`, "i")
  },
  {
    id: "nosql-function-operator",
    description: "$function — executes arbitrary JavaScript in MongoDB 4.4+",
    pattern: new RegExp(`\\$function${sep}`, "i")
  },
  {
    id: "nosql-accumulator-operator",
    description: "$accumulator — custom aggregation with arbitrary JS execution",
    pattern: new RegExp(`\\$accumulator${sep}`, "i")
  },
  {
    id: "nosql-proto-pollution",
    description: "__proto__ — prototype pollution via object key injection",
    pattern: /__proto__/
  },
  {
    id: "nosql-constructor-prototype",
    description: "constructor.prototype — alternative prototype pollution vector (dot notation or JSON key)",
    pattern: /constructor[\s"':.,{\[]*prototype/i
  },
  {
    id: "nosql-proto-bracket",
    description: '["__proto__"] — bracket-notation prototype pollution',
    pattern: /\[["']__proto__["']\]/
  }
];
var nosql_default = NOSQL_PATTERNS;

// node_modules/is-unsafe/src/contexts/log.js
var LOG_PATTERNS = [
  {
    id: "log-crlf-injection",
    description: "CRLF injection: literal \\r or \\n embeds fake log lines",
    pattern: /[\r\n]/
  },
  {
    id: "log-url-encoded-crlf",
    description: "URL-encoded CRLF: %0d, %0a, %0D, %0A — decoded by some log parsers",
    pattern: /%0[dDaA]/
  },
  {
    id: "log-unicode-newline",
    description: "Unicode newline variants: U+2028 (line separator), U+2029 (paragraph separator)",
    pattern: /[\u2028\u2029]/
  },
  {
    id: "log-log4shell-jndi",
    description: "Log4Shell: ${jndi:...} triggers remote code execution in Apache Log4j",
    pattern: /\$\{jndi\s*:/i
  },
  {
    id: "log-log4shell-obfuscated",
    description: "Obfuscated Log4Shell: ${::-j}... lookup-bypass prefix used to evade WAF detection",
    pattern: /\$\{::-/
  },
  {
    id: "log-log4j-lookup",
    description: "Log4j lookup syntax: ${env:...}, ${sys:...}, ${ctx:...} — data exfiltration",
    pattern: /\$\{(?:env|sys|ctx|main|map|sd|web|docker|k8s|spring)\s*:/i
  },
  {
    id: "log-ssti-double-brace",
    description: "SSTI double-brace: {{expression}} — Jinja2, Twig, Handlebars, etc.",
    pattern: /\{\{[\s\S]{0,80}\}\}/
  },
  {
    id: "log-ssti-hash-brace",
    description: "SSTI hash-brace: #{expression} — Thymeleaf, Velocity, Ruby ERB",
    pattern: /#\{[\s\S]{0,80}\}/
  },
  {
    id: "log-ssti-dollar-brace",
    description: "SSTI/EL injection: ${expression with operators or method calls} — JSP EL, Freemarker, SpEL",
    pattern: /\$\{[^}]*(?:\.|\(|\*|\+|\bclass\b|\bruntime\b|\bprocess\b|\bexec\b)[^}]{0,80}\}/i
  },
  {
    id: "log-ssti-percent-tag",
    description: "SSTI ERB/ASP tag: <%= expression %> — Ruby ERB, ASP",
    pattern: /<%=[\s\S]{0,80}%>/
  },
  {
    id: "log-null-byte",
    description: "Null byte: \\x00 or %00 — can truncate log entries in C-backed loggers",
    pattern: /\x00|%00/
  },
  {
    id: "log-ansi-escape",
    description: "ANSI escape sequence: ESC[ — can manipulate terminal output when logs are tailed",
    pattern: /\x1b\[/
  }
];
var log_default = LOG_PATTERNS;

// node_modules/is-unsafe/src/contexts/sql-strict.js
var SQL_STRICT_EXTRA = [
  {
    id: "sql-line-comment",
    description: "SQL line comment: -- followed by whitespace or end of string",
    pattern: /--(?:\s|$)/
  },
  {
    id: "sql-stacked-query",
    description: "Stacked queries: semicolon immediately followed by a SQL keyword",
    pattern: /;\s{0,10}(?:SELECT|INSERT|UPDATE|DELETE|DROP|CREATE|ALTER|EXEC)\b/i
  },
  {
    id: "sql-hex-encoding",
    description: "Hex-encoded string injection: 0x41414141 style (MySQL)",
    pattern: /\b0x[0-9a-f]{4,}/i
  }
];
var SQL_STRICT_PATTERNS = [...sql_default, ...SQL_STRICT_EXTRA];
var sql_strict_default = SQL_STRICT_PATTERNS;

// node_modules/is-unsafe/src/util/decode-entities.js
var NAMED = Object.freeze({
  colon: ":",
  Tab: "\t",
  NewLine: `
`
});
var ENTITY_RE = /&(?:#[xX]0*([0-9a-fA-F]{1,6});?|#0*([0-9]{1,7});?|([a-zA-Z][a-zA-Z0-9]{1,15});)/g;
function decodeEntities(input) {
  if (input.indexOf("&") === -1)
    return input;
  return input.replace(ENTITY_RE, (match, hex, dec, name) => {
    if (name !== undefined) {
      return Object.prototype.hasOwnProperty.call(NAMED, name) ? NAMED[name] : match;
    }
    const cp = hex !== undefined ? parseInt(hex, 16) : parseInt(dec, 10);
    if (!Number.isFinite(cp) || cp > 1114111)
      return match;
    return String.fromCodePoint(cp);
  });
}

// node_modules/is-unsafe/src/index.js
html_default.label = "HTML";
xml_default.label = "XML";
svg_default.label = "SVG";
html_default.decodeEntities = true;
xml_default.decodeEntities = true;
svg_default.decodeEntities = true;
sql_default.label = "SQL";
sql_strict_default.label = "SQL-STRICT";
shell_default.label = "SHELL";
redos_default.label = "REDOS";
nosql_default.label = "NOSQL";
log_default.label = "LOG";
var VALID_CONTEXTS = Object.freeze({
  HTML: html_default,
  XML: xml_default,
  SVG: svg_default,
  SQL: sql_default,
  "SQL-STRICT": sql_strict_default,
  SHELL: shell_default,
  REDOS: redos_default,
  NOSQL: nosql_default,
  LOG: log_default
});
function assertString(value) {
  if (typeof value !== "string") {
    throw new TypeError(`is-unsafe: first argument must be a string, got ${typeof value}`);
  }
}
function assertContext(context) {
  if (context instanceof RegExp)
    return;
  if (Array.isArray(context)) {
    if (context.length === 0) {
      throw new TypeError("is-unsafe: context must not be an empty array");
    }
    if (Array.isArray(context[0])) {
      for (const list of context) {
        if (!Array.isArray(list) || list.length === 0) {
          throw new TypeError("is-unsafe: each context in the array must be a non-empty pattern array (PatternList)");
        }
      }
    }
    return;
  }
  throw new TypeError(`is-unsafe: second argument must be a PatternList (e.g. HTML), ` + `an array of PatternLists (e.g. [HTML, XML]), or a RegExp. Got: ${typeof context}`);
}
function normalise(context) {
  if (context instanceof RegExp)
    return { lists: null, regex: context };
  if (Array.isArray(context[0]))
    return { lists: context, regex: null };
  return { lists: [context], regex: null };
}
function decodedCopy(value, list) {
  if (!list.decodeEntities)
    return null;
  const decoded = decodeEntities(value);
  return decoded === value ? null : decoded;
}
function matchList(value, list) {
  const label = list.label ?? "CUSTOM";
  const decoded = decodedCopy(value, list);
  for (const rule of list) {
    if (rule.pattern.test(value) || decoded !== null && rule.pattern.test(decoded)) {
      return { context: label, id: rule.id, description: rule.description, pattern: rule.pattern };
    }
  }
  return null;
}
function isUnsafe(value, context) {
  assertString(value);
  assertContext(context);
  const { lists, regex } = normalise(context);
  if (regex)
    return regex.test(value);
  for (const list of lists) {
    if (matchList(value, list) !== null)
      return true;
  }
  return false;
}

// node_modules/fast-xml-parser/src/xmlparser/OrderedObjParser.js
function extractRawAttributes(prefixedAttrs, options) {
  if (!prefixedAttrs)
    return {};
  const attrs = options.attributesGroupName ? prefixedAttrs[options.attributesGroupName] : prefixedAttrs;
  if (!attrs)
    return {};
  const rawAttrs = {};
  for (const key in attrs) {
    if (key.startsWith(options.attributeNamePrefix)) {
      const rawName = key.substring(options.attributeNamePrefix.length);
      rawAttrs[rawName] = attrs[key];
    } else {
      rawAttrs[key] = attrs[key];
    }
  }
  return rawAttrs;
}
function extractNamespace(rawTagName) {
  if (!rawTagName || typeof rawTagName !== "string")
    return;
  const colonIndex = rawTagName.indexOf(":");
  if (colonIndex !== -1 && colonIndex > 0) {
    const ns = rawTagName.substring(0, colonIndex);
    if (ns !== "xmlns") {
      return ns;
    }
  }
  return;
}

class OrderedObjParser {
  constructor(options, externalEntities) {
    this.options = options;
    this.currentNode = null;
    this.tagsNodeStack = [];
    this.parseXml = parseXml;
    this.parseTextData = parseTextData;
    this.resolveNameSpace = resolveNameSpace;
    this.buildAttributesMap = buildAttributesMap;
    this.isItStopNode = isItStopNode;
    this.replaceEntitiesValue = replaceEntitiesValue;
    this.readStopNodeData = readStopNodeData;
    this.saveTextToParentTag = saveTextToParentTag;
    this.addChild = addChild;
    this.ignoreAttributesFn = getIgnoreAttributesFn(this.options.ignoreAttributes);
    this.entityExpansionCount = 0;
    this.currentExpandedLength = 0;
    this.doctypefound = false;
    let namedEntities = { ...XML };
    if (this.options.entityDecoder) {
      this.entityDecoder = this.options.entityDecoder;
    } else {
      if (typeof this.options.htmlEntities === "object")
        namedEntities = this.options.htmlEntities;
      else if (this.options.htmlEntities === true)
        namedEntities = { ...COMMON_HTML, ...CURRENCY };
      this.entityDecoder = new EntityDecoder({
        namedEntities: { ...namedEntities, ...externalEntities },
        numericAllowed: this.options.htmlEntities,
        limit: {
          maxTotalExpansions: this.options.processEntities.maxTotalExpansions,
          maxExpandedLength: this.options.processEntities.maxExpandedLength,
          applyLimitsTo: this.options.processEntities.appliesTo
        },
        onInputEntity: (name, value) => isUnsafe(value, [html_default, xml_default]) ? ENTITY_ACTION.BLOCK : ENTITY_ACTION.ALLOW
      });
    }
    this.matcher = new Matcher;
    this.readonlyMatcher = this.matcher.readOnly();
    this.isCurrentNodeStopNode = false;
    this.stopNodeExpressionsSet = new ExpressionSet;
    const stopNodesOpts = this.options.stopNodes;
    if (stopNodesOpts && stopNodesOpts.length > 0) {
      for (let i = 0;i < stopNodesOpts.length; i++) {
        const stopNodeExp = stopNodesOpts[i];
        if (typeof stopNodeExp === "string") {
          this.stopNodeExpressionsSet.add(new Expression(stopNodeExp));
        } else if (stopNodeExp instanceof Expression) {
          this.stopNodeExpressionsSet.add(stopNodeExp);
        }
      }
      this.stopNodeExpressionsSet.seal();
    }
  }
}
function parseTextData(val, tagName, jPath, dontTrim, hasAttributes, isLeafNode, escapeEntities) {
  const options = this.options;
  if (val !== undefined) {
    if (options.trimValues && !dontTrim) {
      val = val.trim();
    }
    if (val.length > 0) {
      if (!escapeEntities)
        val = this.replaceEntitiesValue(val, tagName, jPath);
      const jPathOrMatcher = options.jPath ? jPath.toString() : jPath;
      const newval = options.tagValueProcessor(tagName, val, jPathOrMatcher, hasAttributes, isLeafNode);
      if (newval === null || newval === undefined) {
        return val;
      } else if (typeof newval !== typeof val || newval !== val) {
        return newval;
      } else if (options.trimValues) {
        return parseValue(val, options.parseTagValue, options.numberParseOptions);
      } else {
        const trimmedVal = val.trim();
        if (trimmedVal === val) {
          return parseValue(val, options.parseTagValue, options.numberParseOptions);
        } else {
          return val;
        }
      }
    }
  }
}
function resolveNameSpace(tagname) {
  if (this.options.removeNSPrefix) {
    const tags = tagname.split(":");
    const prefix = tagname.charAt(0) === "/" ? "/" : "";
    if (tags[0] === "xmlns") {
      return "";
    }
    if (tags.length === 2) {
      tagname = prefix + tags[1];
    }
  }
  return tagname;
}
var attrsRegx = /([^\s=]+)\s*(=\s*(?:"([^"]*)"|'([^']*)'))?/gm;
function attrValue(match) {
  return match[3] !== undefined ? match[3] : match[4];
}
function buildAttributesMap(attrStr, jPath, tagName, force = false) {
  const options = this.options;
  if (force === true || options.ignoreAttributes !== true && typeof attrStr === "string") {
    const matches = getAllMatches(attrStr, attrsRegx);
    const len = matches.length;
    const attrs = {};
    const processedVals = new Array(len);
    let hasRawAttrs = false;
    const rawAttrsForMatcher = {};
    for (let i = 0;i < len; i++) {
      const attrName = this.resolveNameSpace(matches[i][1]);
      const oldVal = attrValue(matches[i]);
      if (attrName.length && oldVal !== undefined) {
        let val = oldVal;
        if (options.trimValues)
          val = val.trim();
        val = this.replaceEntitiesValue(val, tagName, this.readonlyMatcher);
        processedVals[i] = val;
        rawAttrsForMatcher[attrName] = val;
        hasRawAttrs = true;
      }
    }
    if (hasRawAttrs && typeof jPath === "object" && jPath.updateCurrent) {
      jPath.updateCurrent(rawAttrsForMatcher);
    }
    const jPathStr = options.jPath ? jPath.toString() : this.readonlyMatcher;
    let hasAttrs = false;
    for (let i = 0;i < len; i++) {
      const attrName = this.resolveNameSpace(matches[i][1]);
      if (this.ignoreAttributesFn(attrName, jPathStr))
        continue;
      let aName = options.attributeNamePrefix + attrName;
      if (attrName.length) {
        if (options.transformAttributeName) {
          aName = options.transformAttributeName(aName);
        }
        aName = sanitizeName(aName, options);
        if (attrValue(matches[i]) !== undefined) {
          const oldVal = processedVals[i];
          const newVal = options.attributeValueProcessor(attrName, oldVal, jPathStr);
          if (newVal === null || newVal === undefined) {
            attrs[aName] = oldVal;
          } else if (typeof newVal !== typeof oldVal || newVal !== oldVal) {
            attrs[aName] = newVal;
          } else {
            attrs[aName] = parseValue(oldVal, options.parseAttributeValue, options.numberParseOptions);
          }
          hasAttrs = true;
        } else if (options.allowBooleanAttributes) {
          attrs[aName] = true;
          hasAttrs = true;
        }
      }
    }
    if (!hasAttrs)
      return;
    if (options.attributesGroupName && !options.preserveOrder) {
      const attrCollection = {};
      attrCollection[options.attributesGroupName] = attrs;
      return attrCollection;
    }
    return attrs;
  }
}
var parseXml = function(xmlData) {
  const options = this.options;
  const crlfPositions = options.captureMetaData ? [] : undefined;
  xmlData = xmlData.replace(/\r\n?/g, options.captureMetaData ? (newline, index) => {
    if (newline.length === 2) {
      crlfPositions.push(index - crlfPositions.length);
    }
    return `
`;
  } : `
`);
  const xmlObj = new XmlNode("!xml");
  let currentNode = xmlObj;
  let textData = "";
  this.matcher.reset();
  this.entityDecoder.reset();
  this.entityExpansionCount = 0;
  this.currentExpandedLength = 0;
  this.doctypefound = false;
  const docTypeReader = new DocTypeReader(options.processEntities);
  const xmlLen = xmlData.length;
  for (let i = 0;i < xmlLen; i++) {
    const ch = xmlData[i];
    if (ch === "<") {
      const c1 = xmlData.charCodeAt(i + 1);
      if (c1 === 47) {
        const closeIndex = findClosingIndex(xmlData, ">", i, "Closing Tag is not closed.");
        let tagName = xmlData.substring(i + 2, closeIndex).trim();
        if (options.removeNSPrefix) {
          const colonIndex = tagName.indexOf(":");
          if (colonIndex !== -1) {
            tagName = tagName.substr(colonIndex + 1);
          }
        }
        tagName = transformTagName(options.transformTagName, tagName, "", options).tagName;
        if (currentNode) {
          textData = this.saveTextToParentTag(textData, currentNode, this.readonlyMatcher);
        }
        const lastTagName = this.matcher.getCurrentTag();
        if (tagName && options.unpairedTagsSet.has(tagName)) {
          throw new Error(`Unpaired tag can not be used as closing tag: </${tagName}>`);
        }
        if (lastTagName && options.unpairedTagsSet.has(lastTagName)) {
          this.matcher.pop();
          this.tagsNodeStack.pop();
        }
        this.matcher.pop();
        this.isCurrentNodeStopNode = false;
        currentNode = this.tagsNodeStack.pop() || xmlObj;
        if (options.captureMetaData && currentNode) {
          currentNode.addEndIndex(getOriginalIndex(closeIndex + 1, crlfPositions));
        }
        textData = "";
        i = closeIndex;
      } else if (c1 === 63) {
        let tagData = readTagExp(xmlData, i, false, "?>");
        if (!tagData)
          throw new Error("Pi Tag is not closed.");
        textData = this.saveTextToParentTag(textData, currentNode, this.readonlyMatcher);
        const attsMap = this.buildAttributesMap(tagData.tagExp, this.matcher, tagData.tagName, true);
        if (attsMap) {
          const ver = attsMap[this.options.attributeNamePrefix + "version"];
          this.entityDecoder.setXmlVersion(Number(ver) || 1);
          docTypeReader.setXmlVersion(Number(ver) || 1);
        }
        if (options.ignoreDeclaration && tagData.tagName === "?xml" || options.ignorePiTags) {} else {
          const childNode = new XmlNode(tagData.tagName);
          childNode.add(options.textNodeName, "");
          if (tagData.tagName !== tagData.tagExp && tagData.attrExpPresent && options.ignoreAttributes !== true) {
            childNode[":@"] = attsMap;
          }
          const startIndex = options.captureMetaData ? getOriginalIndex(i, crlfPositions) : i;
          this.addChild(currentNode, childNode, this.readonlyMatcher, startIndex);
          if (options.captureMetaData) {
            currentNode.addEndIndex(getOriginalIndex(tagData.closeIndex + 2, crlfPositions));
          }
        }
        i = tagData.closeIndex + 1;
      } else if (c1 === 33 && xmlData.charCodeAt(i + 2) === 45 && xmlData.charCodeAt(i + 3) === 45) {
        const endIndex = findClosingIndex(xmlData, "-->", i + 4, "Comment is not closed.");
        if (options.commentPropName) {
          const comment = xmlData.substring(i + 4, endIndex - 2);
          textData = this.saveTextToParentTag(textData, currentNode, this.readonlyMatcher);
          currentNode.add(options.commentPropName, [{ [options.textNodeName]: comment }]);
        }
        i = endIndex;
      } else if (c1 === 33 && xmlData.charCodeAt(i + 2) === 68) {
        if (this.doctypefound)
          throw new Error("Multiple DOCTYPE declarations found.");
        this.doctypefound = true;
        const result = docTypeReader.readDocType(xmlData, i);
        this.entityDecoder.addInputEntities(result.entities);
        i = result.i;
      } else if (c1 === 33 && xmlData.charCodeAt(i + 2) === 91) {
        const closeIndex = findClosingIndex(xmlData, "]]>", i, "CDATA is not closed.") - 2;
        const tagExp = xmlData.substring(i + 9, closeIndex);
        textData = this.saveTextToParentTag(textData, currentNode, this.readonlyMatcher);
        let val = this.parseTextData(tagExp, currentNode.tagname, this.readonlyMatcher, true, false, true, true);
        if (val == undefined)
          val = "";
        if (options.cdataPropName) {
          currentNode.add(options.cdataPropName, [{ [options.textNodeName]: tagExp }]);
        } else {
          currentNode.add(options.textNodeName, val);
        }
        i = closeIndex + 2;
      } else {
        let result = readTagExp(xmlData, i, options.removeNSPrefix);
        if (!result) {
          const context = xmlData.substring(Math.max(0, i - 50), Math.min(xmlLen, i + 50));
          throw new Error(`readTagExp returned undefined at position ${i}. Context: "${context}"`);
        }
        let tagName = result.tagName;
        const rawTagName = result.rawTagName;
        let tagExp = result.tagExp;
        let attrExpPresent = result.attrExpPresent;
        let closeIndex = result.closeIndex;
        ({ tagName, tagExp } = transformTagName(options.transformTagName, tagName, tagExp, options));
        if (options.strictReservedNames && (tagName === options.commentPropName || tagName === options.cdataPropName || tagName === options.textNodeName || tagName === options.attributesGroupName)) {
          throw new Error(`Invalid tag name: ${tagName}`);
        }
        if (currentNode && textData) {
          if (currentNode.tagname !== "!xml") {
            textData = this.saveTextToParentTag(textData, currentNode, this.readonlyMatcher, false);
          }
        }
        const lastTag = currentNode;
        if (lastTag && options.unpairedTagsSet.has(lastTag.tagname)) {
          currentNode = this.tagsNodeStack.pop();
          this.matcher.pop();
        }
        let isSelfClosing = false;
        if (tagExp.length > 0 && tagExp.lastIndexOf("/") === tagExp.length - 1) {
          isSelfClosing = true;
          if (tagName[tagName.length - 1] === "/") {
            tagName = tagName.substr(0, tagName.length - 1);
            tagExp = tagName;
          } else {
            tagExp = tagExp.substr(0, tagExp.length - 1);
          }
          attrExpPresent = tagName !== tagExp;
        }
        let prefixedAttrs = null;
        let rawAttrs = {};
        let namespace = undefined;
        namespace = extractNamespace(rawTagName);
        if (tagName !== xmlObj.tagname) {
          this.matcher.push(tagName, {}, namespace);
        }
        if (tagName !== tagExp && attrExpPresent) {
          prefixedAttrs = this.buildAttributesMap(tagExp, this.matcher, tagName);
          if (prefixedAttrs) {
            rawAttrs = extractRawAttributes(prefixedAttrs, options);
          }
        }
        if (tagName !== xmlObj.tagname) {
          this.isCurrentNodeStopNode = this.isItStopNode();
        }
        const startIndex = options.captureMetaData ? getOriginalIndex(i, crlfPositions) : i;
        if (this.isCurrentNodeStopNode) {
          let tagContent = "";
          if (isSelfClosing) {
            i = result.closeIndex;
          } else if (options.unpairedTagsSet.has(tagName)) {
            i = result.closeIndex;
          } else {
            const result = this.readStopNodeData(xmlData, rawTagName, closeIndex + 1);
            if (!result)
              throw new Error(`Unexpected end of ${rawTagName}`);
            i = result.i;
            tagContent = result.tagContent;
          }
          const childNode = new XmlNode(tagName);
          if (prefixedAttrs) {
            childNode[":@"] = prefixedAttrs;
          }
          childNode.add(options.textNodeName, tagContent);
          this.matcher.pop();
          this.isCurrentNodeStopNode = false;
          this.addChild(currentNode, childNode, this.readonlyMatcher, startIndex);
          if (options.captureMetaData) {
            currentNode.addEndIndex(getOriginalIndex(i + 1, crlfPositions));
          }
        } else {
          if (isSelfClosing) {
            ({ tagName, tagExp } = transformTagName(options.transformTagName, tagName, tagExp, options));
            const childNode = new XmlNode(tagName);
            if (prefixedAttrs) {
              childNode[":@"] = prefixedAttrs;
            }
            this.addChild(currentNode, childNode, this.readonlyMatcher, startIndex);
            if (options.captureMetaData) {
              currentNode.addEndIndex(getOriginalIndex(closeIndex + 1, crlfPositions));
            }
            this.matcher.pop();
            this.isCurrentNodeStopNode = false;
          } else if (options.unpairedTagsSet.has(tagName)) {
            const childNode = new XmlNode(tagName);
            if (prefixedAttrs) {
              childNode[":@"] = prefixedAttrs;
            }
            this.addChild(currentNode, childNode, this.readonlyMatcher, startIndex);
            if (options.captureMetaData) {
              currentNode.addEndIndex(getOriginalIndex(result.closeIndex + 1, crlfPositions));
            }
            this.matcher.pop();
            this.isCurrentNodeStopNode = false;
            i = result.closeIndex;
            continue;
          } else {
            const childNode = new XmlNode(tagName);
            if (this.tagsNodeStack.length > options.maxNestedTags) {
              throw new Error("Maximum nested tags exceeded");
            }
            this.tagsNodeStack.push(currentNode);
            if (prefixedAttrs) {
              childNode[":@"] = prefixedAttrs;
            }
            this.addChild(currentNode, childNode, this.readonlyMatcher, startIndex);
            currentNode = childNode;
          }
          textData = "";
          i = closeIndex;
        }
      }
    } else {
      textData += xmlData[i];
    }
  }
  return xmlObj.child;
};
function getOriginalIndex(index, crlfPositions) {
  let low = 0;
  let high = crlfPositions.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (crlfPositions[middle] < index)
      low = middle + 1;
    else
      high = middle;
  }
  return index + low;
}
function addChild(currentNode, childNode, matcher, startIndex) {
  if (!this.options.captureMetaData)
    startIndex = undefined;
  const jPathOrMatcher = this.options.jPath ? matcher.toString() : matcher;
  const result = this.options.updateTag(childNode.tagname, jPathOrMatcher, childNode[":@"]);
  if (result === false) {} else if (typeof result === "string") {
    childNode.tagname = result;
    currentNode.addChild(childNode, startIndex);
  } else {
    currentNode.addChild(childNode, startIndex);
  }
}
function replaceEntitiesValue(val, tagName, jPath) {
  const entityConfig = this.options.processEntities;
  if (!entityConfig || !entityConfig.enabled) {
    return val;
  }
  if (entityConfig.allowedTags) {
    const jPathOrMatcher = this.options.jPath ? jPath.toString() : jPath;
    const allowed = Array.isArray(entityConfig.allowedTags) ? entityConfig.allowedTags.includes(tagName) : entityConfig.allowedTags(tagName, jPathOrMatcher);
    if (!allowed) {
      return val;
    }
  }
  if (entityConfig.tagFilter) {
    const jPathOrMatcher = this.options.jPath ? jPath.toString() : jPath;
    if (!entityConfig.tagFilter(tagName, jPathOrMatcher)) {
      return val;
    }
  }
  return this.entityDecoder.decode(val);
}
function saveTextToParentTag(textData, parentNode, matcher, isLeafNode) {
  if (textData) {
    if (isLeafNode === undefined)
      isLeafNode = parentNode.child.length === 0;
    textData = this.parseTextData(textData, parentNode.tagname, matcher, false, parentNode[":@"] ? Object.keys(parentNode[":@"]).length !== 0 : false, isLeafNode);
    if (textData !== undefined && textData !== "")
      parentNode.add(this.options.textNodeName, textData);
    textData = "";
  }
  return textData;
}
function isItStopNode() {
  if (this.stopNodeExpressionsSet.size === 0)
    return false;
  return this.matcher.matchesAny(this.stopNodeExpressionsSet);
}
function tagExpWithClosingIndex(xmlData, i, closingChar = ">") {
  const len = xmlData.length;
  const closeCode0 = closingChar.charCodeAt(0);
  const closeCode1 = closingChar.length > 1 ? closingChar.charCodeAt(1) : -1;
  let result = "";
  let segmentStart = i;
  for (let index = i;index < len; index++) {
    const code = xmlData.charCodeAt(index);
    if (code === 34 || code === 39) {
      index = xmlData.indexOf(xmlData[index], index + 1);
      if (index === -1)
        return;
    } else if (code === closeCode0) {
      if (closeCode1 !== -1) {
        if (xmlData.charCodeAt(index + 1) === closeCode1) {
          result += xmlData.substring(segmentStart, index);
          return { data: result, index };
        }
      } else {
        result += xmlData.substring(segmentStart, index);
        return { data: result, index };
      }
    } else if (code === 9) {
      result += xmlData.substring(segmentStart, index) + " ";
      segmentStart = index + 1;
    }
  }
}
function findClosingIndex(xmlData, str, i, errMsg) {
  const closingIndex = xmlData.indexOf(str, i);
  if (closingIndex === -1) {
    throw new Error(errMsg);
  } else {
    return closingIndex + str.length - 1;
  }
}
function findClosingChar(xmlData, char, i, errMsg) {
  const closingIndex = xmlData.indexOf(char, i);
  if (closingIndex === -1)
    throw new Error(errMsg);
  return closingIndex;
}
function readTagExp(xmlData, i, removeNSPrefix, closingChar = ">") {
  const result = tagExpWithClosingIndex(xmlData, i + 1, closingChar);
  if (!result)
    return;
  let tagExp = result.data;
  const closeIndex = result.index;
  const separatorIndex = tagExp.search(/\s/);
  let tagName = tagExp;
  let attrExpPresent = true;
  if (separatorIndex !== -1) {
    tagName = tagExp.substring(0, separatorIndex);
    tagExp = tagExp.substring(separatorIndex + 1).trimStart();
  }
  const rawTagName = tagName;
  if (removeNSPrefix) {
    const colonIndex = tagName.indexOf(":");
    if (colonIndex !== -1) {
      tagName = tagName.substr(colonIndex + 1);
      attrExpPresent = tagName !== result.data.substr(colonIndex + 1);
    }
  }
  return {
    tagName,
    tagExp,
    closeIndex,
    attrExpPresent,
    rawTagName
  };
}
function readStopNodeData(xmlData, tagName, i) {
  const startIndex = i;
  let openTagCount = 1;
  let lenient = false;
  let nextGt = -1;
  const xmllen = xmlData.length;
  for (;i < xmllen; i++) {
    if (xmlData[i] === "<") {
      const c1 = xmlData.charCodeAt(i + 1);
      if (c1 === 47) {
        const closeIndex = findClosingChar(xmlData, ">", i, `${tagName} is not closed`);
        let closeTagName = xmlData.substring(i + 2, closeIndex).trim();
        if (closeTagName === tagName) {
          openTagCount--;
          if (openTagCount === 0) {
            return {
              tagContent: xmlData.substring(startIndex, i),
              i: closeIndex
            };
          }
        }
        i = closeIndex;
      } else if (c1 === 63) {
        const closeIndex = findClosingIndex(xmlData, "?>", i + 1, "StopNode is not closed.");
        i = closeIndex;
      } else if (c1 === 33 && xmlData.charCodeAt(i + 2) === 45 && xmlData.charCodeAt(i + 3) === 45) {
        const closeIndex = findClosingIndex(xmlData, "-->", i + 3, "StopNode is not closed.");
        i = closeIndex;
      } else if (c1 === 33 && xmlData.charCodeAt(i + 2) === 91) {
        const closeIndex = findClosingIndex(xmlData, "]]>", i, "StopNode is not closed.") - 2;
        i = closeIndex;
      } else {
        const tagData = lenient ? undefined : readTagExp(xmlData, i, false);
        if (tagData) {
          const openTagName = tagData.tagName;
          if (openTagName === tagName && tagData.tagExp[tagData.tagExp.length - 1] !== "/") {
            openTagCount++;
          }
          i = tagData.closeIndex;
        } else {
          lenient = true;
          if (nextGt < i) {
            nextGt = xmlData.indexOf(">", i);
            if (nextGt === -1)
              return;
          }
          const nextLt = xmlData.indexOf("<", i + 1);
          if (nextLt === -1 || nextLt > nextGt) {
            const exp = xmlData.substring(i + 1, nextGt);
            const sep = exp.search(/\s/);
            const name = sep === -1 ? exp : exp.substring(0, sep);
            if (name === tagName && exp[exp.length - 1] !== "/")
              openTagCount++;
            i = nextGt;
          }
        }
      }
    }
  }
}
function parseValue(val, shouldParse, options) {
  if (shouldParse && typeof val === "string") {
    const newval = val.trim();
    if (newval === "true")
      return true;
    else if (newval === "false")
      return false;
    else
      return toNumber(val, options);
  } else {
    if (isExist(val)) {
      return val;
    } else {
      return "";
    }
  }
}
function transformTagName(fn, tagName, tagExp, options) {
  if (fn) {
    const newTagName = fn(tagName);
    if (tagExp === tagName) {
      tagExp = newTagName;
    }
    tagName = newTagName;
  }
  tagName = sanitizeName(tagName, options);
  return { tagName, tagExp };
}
function sanitizeName(name, options) {
  if (criticalProperties.includes(name)) {
    throw new Error(`[SECURITY] Invalid name: "${name}" is a reserved JavaScript keyword that could cause prototype pollution`);
  } else if (DANGEROUS_PROPERTY_NAMES.includes(name)) {
    return options.onDangerousProperty(name);
  }
  return name;
}

// node_modules/fast-xml-parser/src/xmlparser/node2json.js
var METADATA_SYMBOL2 = XmlNode.getMetaDataSymbol();
function stripAttributePrefix(attrs, prefix) {
  if (!attrs || typeof attrs !== "object")
    return {};
  if (!prefix)
    return attrs;
  const rawAttrs = {};
  for (const key in attrs) {
    if (key.startsWith(prefix)) {
      const rawName = key.substring(prefix.length);
      rawAttrs[rawName] = attrs[key];
    } else {
      rawAttrs[key] = attrs[key];
    }
  }
  return rawAttrs;
}
function prettify(node, options, matcher, readonlyMatcher) {
  return compress(node, options, matcher, readonlyMatcher);
}
function compress(arr, options, matcher, readonlyMatcher) {
  let text;
  const compressedObj = {};
  for (let i = 0;i < arr.length; i++) {
    const tagObj = arr[i];
    const property = propName(tagObj);
    if (property !== undefined && property !== options.textNodeName) {
      const rawAttrs = stripAttributePrefix(tagObj[":@"] || {}, options.attributeNamePrefix);
      matcher.push(property, rawAttrs);
    }
    if (property === options.textNodeName) {
      if (text === undefined)
        text = tagObj[property];
      else
        text += "" + tagObj[property];
    } else if (property === undefined) {
      continue;
    } else if (tagObj[property]) {
      let val = compress(tagObj[property], options, matcher, readonlyMatcher);
      const isLeaf = isLeafTag(val, options);
      if (Object.keys(val).length === 0 && options.alwaysCreateTextNode) {
        val[options.textNodeName] = "";
      }
      if (tagObj[":@"]) {
        assignAttributes(val, tagObj[":@"], readonlyMatcher, options);
      } else if (Object.keys(val).length === 1 && val[options.textNodeName] !== undefined && !options.alwaysCreateTextNode) {
        val = val[options.textNodeName];
      } else if (Object.keys(val).length === 0) {
        if (options.alwaysCreateTextNode)
          val[options.textNodeName] = "";
        else
          val = "";
      }
      if (tagObj[METADATA_SYMBOL2] !== undefined && typeof val === "object" && val !== null) {
        val[METADATA_SYMBOL2] = tagObj[METADATA_SYMBOL2];
      }
      if (compressedObj[property] !== undefined && Object.prototype.hasOwnProperty.call(compressedObj, property)) {
        if (!Array.isArray(compressedObj[property])) {
          compressedObj[property] = [compressedObj[property]];
        }
        compressedObj[property].push(val);
      } else {
        const jPathOrMatcher = options.jPath ? readonlyMatcher.toString() : readonlyMatcher;
        if (options.isArray(property, jPathOrMatcher, isLeaf)) {
          compressedObj[property] = [val];
        } else {
          compressedObj[property] = val;
        }
      }
      if (property !== undefined && property !== options.textNodeName) {
        matcher.pop();
      }
    }
  }
  if (typeof text === "string") {
    if (text.length > 0)
      compressedObj[options.textNodeName] = text;
  } else if (text !== undefined)
    compressedObj[options.textNodeName] = text;
  return compressedObj;
}
function propName(obj) {
  const keys = Object.keys(obj);
  for (let i = 0;i < keys.length; i++) {
    const key = keys[i];
    if (key !== ":@")
      return key;
  }
}
function assignAttributes(obj, attrMap, readonlyMatcher, options) {
  if (attrMap) {
    const keys = Object.keys(attrMap);
    const len = keys.length;
    for (let i = 0;i < len; i++) {
      const atrrName = keys[i];
      const rawAttrName = atrrName.startsWith(options.attributeNamePrefix) ? atrrName.substring(options.attributeNamePrefix.length) : atrrName;
      const jPathOrMatcher = options.jPath ? readonlyMatcher.toString() + "." + rawAttrName : readonlyMatcher;
      if (options.isArray(atrrName, jPathOrMatcher, true, true)) {
        obj[atrrName] = [attrMap[atrrName]];
      } else {
        obj[atrrName] = attrMap[atrrName];
      }
    }
  }
}
function isLeafTag(obj, options) {
  const { textNodeName } = options;
  const propCount = Object.keys(obj).length;
  if (propCount === 0) {
    return true;
  }
  if (propCount === 1 && (obj[textNodeName] || typeof obj[textNodeName] === "boolean" || obj[textNodeName] === 0)) {
    return true;
  }
  return false;
}

// node_modules/fast-xml-parser/src/xmlparser/XMLParser.js
class XMLParser {
  constructor(options) {
    this.externalEntities = {};
    this.options = buildOptions(options);
  }
  parse(xmlData, validationOption) {
    if (typeof xmlData !== "string" && xmlData.toString) {
      if (xmlData instanceof Uint8Array && !(typeof Buffer !== "undefined" && Buffer.isBuffer(xmlData))) {
        xmlData = new TextDecoder("utf-8", { ignoreBOM: true }).decode(xmlData);
      } else {
        xmlData = xmlData.toString();
      }
    } else if (typeof xmlData !== "string") {
      throw new Error("XML data is accepted in String or Bytes[] form.");
    }
    if (validationOption) {
      if (validationOption === true)
        validationOption = {};
      const result = validate(xmlData, validationOption);
      if (result !== true) {
        throw Error(`${result.err.msg}:${result.err.line}:${result.err.col}`);
      }
    }
    const orderedObjParser = new OrderedObjParser(this.options, this.externalEntities);
    const orderedResult = orderedObjParser.parseXml(xmlData);
    if (this.options.preserveOrder || orderedResult === undefined)
      return orderedResult;
    else
      return prettify(orderedResult, this.options, orderedObjParser.matcher, orderedObjParser.readonlyMatcher);
  }
  addEntity(key, value) {
    if (value.indexOf("&") !== -1) {
      throw new Error("Entity value can't have '&'");
    } else if (key.indexOf("&") !== -1 || key.indexOf(";") !== -1) {
      throw new Error("An entity must be set without '&' and ';'. Eg. use '#xD' for '&#xD;'");
    } else if (value === "&") {
      throw new Error("An entity with value '&' is not permitted");
    } else {
      this.externalEntities[key] = value;
    }
  }
  static getMetaDataSymbol() {
    return XmlNode.getMetaDataSymbol();
  }
}

// src/yahoo/vendor/client.ts
var YAHOO_TOKEN_URL = "https://api.login.yahoo.com/oauth2/get_token";
var YAHOO_FANTASY_BASE = "https://fantasysports.yahooapis.com/fantasy/v2";
var xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  parseTagValue: true,
  trimValues: true
});

class YahooClient {
  tokens;
  clientId;
  clientSecret;
  lastRequestAt = 0;
  minRequestSpacingMs = 1000;
  constructor(opts) {
    this.tokens = opts.tokens;
    this.clientId = opts.clientId;
    this.clientSecret = opts.clientSecret;
  }
  getTokens() {
    return this.tokens;
  }
  refreshing = null;
  ensureFreshToken() {
    if (Date.now() < this.tokens.expires_at - 60000)
      return Promise.resolve();
    if (!this.refreshing) {
      this.refreshing = this.refresh().finally(() => {
        this.refreshing = null;
      });
    }
    return this.refreshing;
  }
  async refresh() {
    const body = new URLSearchParams({
      client_id: this.clientId,
      client_secret: this.clientSecret,
      redirect_uri: "oob",
      refresh_token: this.tokens.refresh_token,
      grant_type: "refresh_token"
    });
    const res = await fetch(YAHOO_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body
    });
    if (!res.ok) {
      throw new Error(`Yahoo token refresh failed: ${res.status} ${await res.text()}`);
    }
    const json = await res.json();
    this.tokens = {
      access_token: json.access_token,
      refresh_token: json.refresh_token ?? this.tokens.refresh_token,
      expires_at: Date.now() + json.expires_in * 1000
    };
  }
  gate = Promise.resolve();
  throttle() {
    const next = this.gate.then(async () => {
      const elapsed = Date.now() - this.lastRequestAt;
      if (elapsed < this.minRequestSpacingMs) {
        await new Promise((r) => setTimeout(r, this.minRequestSpacingMs - elapsed));
      }
      this.lastRequestAt = Date.now();
    });
    this.gate = next.catch(() => {});
    return next;
  }
  async get(path, retries = 4) {
    await this.ensureFreshToken();
    const url = path.startsWith("http") ? path : `${YAHOO_FANTASY_BASE}${path}`;
    let lastErr;
    for (let attempt = 0;attempt < retries; attempt++) {
      await this.throttle();
      const res = await fetch(url, {
        headers: {
          Authorization: `Bearer ${this.tokens.access_token}`,
          Accept: "application/xml"
        },
        cache: "no-store"
      });
      if (res.ok) {
        return parseYahooXml(await res.text());
      }
      if (res.status === 999 || res.status === 429 || res.status >= 500) {
        lastErr = new Error(`Yahoo transient error ${res.status}`);
        await new Promise((r) => setTimeout(r, backoffMs(attempt, res.headers.get("retry-after"))));
        continue;
      }
      throw new Error(`Yahoo error ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  }
}
function parseYahooXml(text) {
  return stripPersonalFields(xml.parse(text));
}
function backoffMs(attempt, retryAfter) {
  const s = Number(retryAfter);
  if (Number.isFinite(s) && s > 0)
    return Math.min(s, 30) * 1000;
  return Math.min(2000 * 2 ** attempt, 20000);
}
function stripPersonalFields(node) {
  if (Array.isArray(node)) {
    for (const item of node)
      stripPersonalFields(item);
  } else if (node && typeof node === "object") {
    const obj = node;
    for (const key of Object.keys(obj)) {
      if (key === "email" || key === "emails")
        delete obj[key];
      else
        stripPersonalFields(obj[key]);
    }
  }
  return node;
}
function buildAuthorizeUrl(opts) {
  const params = new URLSearchParams({
    client_id: opts.clientId,
    redirect_uri: opts.redirectUri,
    response_type: "code",
    scope: "fspt-r",
    state: opts.state
  });
  return `https://api.login.yahoo.com/oauth2/request_auth?${params}`;
}
async function exchangeCode(opts) {
  const body = new URLSearchParams({
    client_id: opts.clientId,
    client_secret: opts.clientSecret,
    redirect_uri: opts.redirectUri,
    code: opts.code,
    grant_type: "authorization_code"
  });
  const res = await fetch(YAHOO_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body
  });
  if (!res.ok) {
    throw new Error(`Yahoo code exchange failed: ${res.status} ${await res.text()}`);
  }
  const json = await res.json();
  return {
    access_token: json.access_token,
    refresh_token: json.refresh_token,
    expires_at: Date.now() + json.expires_in * 1000
  };
}

// src/yahoo/vendor/reader.ts
function arr(v) {
  if (v === undefined || v === null || v === "")
    return [];
  return Array.isArray(v) ? v : [v];
}
function num(v) {
  if (v === undefined || v === null || v === "" || v === "-")
    return null;
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : null;
}
function str(v) {
  return v === undefined || v === null ? "" : String(v);
}
function content(parsed) {
  return parsed?.fantasy_content ?? {};
}
function leagueKeyOf(teamKey) {
  return teamKey.replace(/\.t\.\d+$/, "");
}
var LEAGUE_KEY_RE = /^\d+\.l\.\d+$/;
var TEAM_KEY_RE = /^\d+\.l\.\d+\.t\.\d+$/;
function assertLeagueKey(k) {
  if (!LEAGUE_KEY_RE.test(k))
    throw new Error("Bad league key");
  return k;
}
function assertTeamKey(k) {
  if (!TEAM_KEY_RE.test(k))
    throw new Error("Bad team key");
  return k;
}
function normaliseStatus(code) {
  const c = str(code).trim().toUpperCase();
  if (!c)
    return "OK";
  if (c === "O" || c === "OUT")
    return "O";
  if (c === "INJ" || c === "IL" || c === "IL+" || c === "IR")
    return "INJ";
  if (c === "SUSP")
    return "SUSP";
  if (c === "NA")
    return "NA";
  return "Q";
}
var IL_SLOTS = new Set(["IL", "IL+", "IR", "IR+"]);
function isIlSlot(slot) {
  return slot !== null && IL_SLOTS.has(slot.toUpperCase());
}
function parsePlayer(p) {
  const ranks = {};
  for (const r of arr(p?.player_ranks?.player_rank)) {
    const type = str(r?.rank_type);
    const season = str(r?.rank_season);
    const value = num(r?.rank_value);
    if (type && value !== null)
      ranks[season ? `${type}_${season}` : type] = value;
  }
  const po = p?.percent_owned;
  return {
    player_key: str(p?.player_key),
    name: str(p?.name?.full) || `${str(p?.name?.first)} ${str(p?.name?.last)}`.trim(),
    nba_team: str(p?.editorial_team_abbr).toUpperCase(),
    positions: arr(p?.eligible_positions?.position).map(str).filter(Boolean),
    slot: p?.selected_position?.position !== undefined ? str(p.selected_position.position) : null,
    status: normaliseStatus(p?.status),
    status_code: str(p?.status),
    status_full: str(p?.status_full),
    injury_note: str(p?.injury_note),
    undroppable: str(p?.is_undroppable) === "1",
    has_recent_notes: str(p?.has_recent_player_notes) === "1",
    percent_owned: po ? num(po.value) : null,
    percent_owned_delta: po ? num(po.delta) : null,
    ranks,
    ownership: p?.ownership?.ownership_type !== undefined ? str(p.ownership.ownership_type) : null,
    owner_team_key: p?.ownership?.owner_team_key !== undefined ? str(p.ownership.owner_team_key) : null
  };
}
function parsePlayers(node) {
  return arr(node?.player).map(parsePlayer);
}
function parseMyTeams(parsed) {
  const out = [];
  for (const user of arr(content(parsed)?.users?.user)) {
    for (const game of arr(user?.games?.game)) {
      for (const t of arr(game?.teams?.team)) {
        const team_key = str(t?.team_key);
        if (!TEAM_KEY_RE.test(team_key))
          continue;
        out.push({ league_key: leagueKeyOf(team_key), team_key, team_name: str(t?.name) });
      }
    }
  }
  return out;
}
function parseMyLeagues(parsed) {
  const out = [];
  for (const user of arr(content(parsed)?.users?.user)) {
    for (const game of arr(user?.games?.game)) {
      for (const l of arr(game?.leagues?.league))
        out.push(parseLeagueInfo(l));
    }
  }
  return out;
}
function parseLeagueInfo(l) {
  return {
    league_key: str(l?.league_key),
    name: str(l?.name),
    season: num(l?.season),
    scoring_type: str(l?.scoring_type),
    num_teams: num(l?.num_teams)
  };
}
function parseRoster(parsed) {
  const team = content(parsed)?.team ?? {};
  return { team_key: str(team?.team_key), team_name: str(team?.name), players: parsePlayers(team?.roster?.players) };
}
function parseAllRosters(parsed) {
  return arr(content(parsed)?.league?.teams?.team).map((t) => ({
    team_key: str(t?.team_key),
    team_name: str(t?.name),
    players: parsePlayers(t?.roster?.players)
  }));
}
function parseLeaguePlayers(parsed) {
  return parsePlayers(content(parsed)?.league?.players);
}
function parseGameWeeks(parsed) {
  const game = content(parsed)?.game ?? {};
  return arr(game?.game_weeks?.game_week).map((w) => ({ week: num(w?.week) ?? 0, start: str(w?.start), end: str(w?.end) })).filter((w) => w.week > 0);
}

// src/yahoo/map.ts
var str2 = (v) => v === undefined || v === null ? "" : String(v);
var num2 = (v) => {
  if (v === undefined || v === null || v === "" || v === "-")
    return null;
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : null;
};
var content2 = (parsed) => parsed?.fantasy_content ?? {};
var YAHOO_NBA_STATS = {
  0: { name: "GP" },
  1: { name: "GS" },
  2: { name: "MIN", key: "minutes" },
  3: { name: "FGA", key: "fga" },
  4: { name: "FGM", key: "fgm" },
  5: { name: "FG%", key: "fg_pct" },
  6: { name: "FTA", key: "fta" },
  7: { name: "FTM", key: "ftm" },
  8: { name: "FT%", key: "ft_pct" },
  9: { name: "3PTA", key: "fg3a" },
  10: { name: "3PTM", key: "fg3m" },
  11: { name: "3PT%" },
  12: { name: "PTS", key: "pts" },
  13: { name: "OREB", key: "oreb" },
  14: { name: "DREB", key: "dreb" },
  15: { name: "REB", key: "reb" },
  16: { name: "AST", key: "ast" },
  17: { name: "ST", key: "stl" },
  18: { name: "BLK", key: "blk" },
  19: { name: "TO", key: "tov" },
  20: { name: "A/T" },
  21: { name: "PF", key: "pf" },
  27: { name: "DD", key: "dd" },
  28: { name: "TD", key: "td" }
};
var MADE_ATTEMPTED = {
  9004003: ["fgm", "fga"],
  9007006: ["ftm", "fta"],
  9010009: ["fg3m", "fg3a"]
};
var MADE_ATTEMPTED_TOTALS = {
  9004003: ["FGM", "FGA"],
  9007006: ["FTM", "FTA"],
  9010009: ["3PM", "3PA"]
};
function madeAttempted(v) {
  const m = /^\s*(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*$/.exec(str2(v));
  return m ? [Number(m[1]), Number(m[2])] : null;
}
function injuryTag(p) {
  switch (p.status) {
    case "OK":
      return;
    case "O":
      return "OUT";
    case "INJ":
      return "INJ";
    case "SUSP":
      return "SUSP";
    case "NA":
      return "NA";
    default: {
      const c = p.status_code.trim().toUpperCase();
      return c === "GTD" || c === "DTD" || c === "Q" ? c : "GTD";
    }
  }
}
function seasonRank(p) {
  const seasons = Object.keys(p.ranks).filter((k) => /^S_\d{4}$/.test(k)).sort();
  const latest = seasons.at(-1);
  if (latest)
    return p.ranks[latest];
  return p.ranks.OR ?? p.ranks.AR;
}
function toPlayerRef(p, opts = {}) {
  const positions = p.positions.filter((x) => !/^(UTIL|IL\+?|IR\+?|BN|NA)$/i.test(x));
  const out = { name: p.name, player_key: p.player_key };
  if (positions.length)
    out.positions = positions;
  if (p.nba_team)
    out.nba_team = p.nba_team;
  if (isIlSlot(p.slot) && p.status !== "OK")
    out.status = "IL";
  else if (isIlSlot(p.slot))
    out.il_slot_but_healthy = true;
  if (p.slot)
    out.slot = p.slot;
  const tag = injuryTag(p);
  if (tag)
    out.injury = tag;
  if (p.status_code)
    out.yahoo_status = p.status_code;
  if (p.status_full)
    out.yahoo_status_full = p.status_full;
  if (p.injury_note)
    out.injury_note = p.injury_note;
  if (p.has_recent_notes)
    out.news_flag = true;
  if (opts.ranks) {
    const rank = seasonRank(p);
    if (rank !== undefined)
      out.rank = rank;
    if (p.percent_owned !== null)
      out.pct_rostered = p.percent_owned;
  }
  return out;
}
function toLeagueRosters(rosters, myTeamKey) {
  return rosters.filter((t) => t.team_key !== myTeamKey).map((t) => ({
    team: t.team_name,
    team_key: t.team_key,
    roster: t.players.map((p) => {
      const r = { name: p.name };
      const positions = p.positions.filter((x) => !/^(UTIL|IL\+?|IR\+?|BN|NA)$/i.test(x));
      if (positions.length)
        r.positions = positions;
      if (p.slot)
        r.slot = p.slot;
      if (isIlSlot(p.slot) && p.status !== "OK")
        r.status = "IL";
      const tag = injuryTag(p);
      if (tag)
        r.injury = tag;
      return r;
    })
  }));
}
function formatOf(scoringType) {
  switch (scoringType.trim().toLowerCase()) {
    case "head":
      return "h2h_each_category";
    case "headone":
      return "h2h_one_win";
    case "headpoint":
    case "point":
      return "points";
    case "roto":
      return "roto";
    default:
      return;
  }
}
var ymd = (s) => /^\d{4}-\d{2}-\d{2}$/.test(str2(s)) ? str2(s) : null;
var days = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000) + 1;
function longPeriods(weeks) {
  return weeks.filter((w) => ymd(w.start) && ymd(w.end) && days(w.start, w.end) > 7).map((w) => ({ start: w.start, end: w.end }));
}
function teamPeriods(parsedMatchups) {
  const seen = new Set;
  const out = [];
  for (const m of arr(content2(parsedMatchups)?.team?.matchups?.matchup)) {
    const start = ymd(m?.week_start), end = ymd(m?.week_end);
    if (!start || !end || days(start, end) <= 7 || seen.has(start))
      continue;
    seen.add(start);
    out.push({ start, end });
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}
function linkedLeague(parsedSettings, weeks) {
  const l = content2(parsedSettings)?.league ?? {};
  const s = l?.settings ?? {};
  const notes = [];
  const positions = arr(s?.roster_positions?.roster_position).map((r) => ({ position: str2(r?.position), count: num2(r?.count) ?? 0 }));
  const slots = [];
  let bench = 0, il = 0, ilPlus = 0;
  for (const p of positions) {
    const pos = p.position.toUpperCase();
    if (pos === "BN")
      bench += p.count;
    else if (pos === "IL" || pos === "IR")
      il += p.count;
    else if (pos === "IL+" || pos === "IR+")
      ilPlus += p.count;
    else if (pos === "NA")
      notes.push(`The league has ${p.count} NA slot(s) (not-active players); they are not counted as roster spots.`);
    else
      for (let i = 0;i < p.count; i++)
        slots.push(pos === "UTIL" ? "UTIL" : pos);
  }
  const format = formatOf(str2(l?.scoring_type));
  if (!format)
    notes.push(`Yahoo scoring type "${str2(l?.scoring_type)}" is not one the analyst knows: ask the user how the league scores.`);
  const cats = arr(s?.stat_categories?.stats?.stat).filter((c) => str2(c?.is_only_display_stat) !== "1" && str2(c?.enabled) !== "0");
  const nameOf = new Map(cats.map((c) => [num2(c?.stat_id), str2(c?.display_name) || YAHOO_NBA_STATS[num2(c?.stat_id) ?? -1]?.name || str2(c?.name)]));
  const league = {
    teams: num2(l?.num_teams) ?? 0,
    roster_spots: slots.length + bench,
    slots,
    il_slots: il + ilPlus,
    matchup_periods: longPeriods(weeks)
  };
  if (il + ilPlus > 0) {
    league.il_eligible_statuses = ["OUT", "INJ"];
    if (ilPlus > 0)
      notes.push("The league has IL+ slots; which statuses IL+ accepts was not read (Yahoo's settings page shows it).");
  }
  if (format)
    league.format = format;
  if (format === "points") {
    const scoring = {};
    for (const m of arr(s?.stat_modifiers?.stats?.stat)) {
      const id = num2(m?.stat_id);
      const v = num2(m?.value);
      if (id === null || v === null)
        continue;
      scoring[nameOf.get(id) ?? YAHOO_NBA_STATS[id]?.name ?? `stat ${id}`] = v;
    }
    league.scoring = scoring;
  } else {
    league.categories = cats.map((c) => nameOf.get(num2(c?.stat_id)) ?? "");
  }
  const deadline = str2(l?.weekly_deadline);
  if (deadline === "" || deadline === "intraday")
    league.lineup_lock = "daily";
  else
    notes.push(`Lineup deadline "${deadline}" was not mapped: ask whether lineups lock daily or weekly.`);
  const end = ymd(l?.end_date);
  if (end)
    league.season_end = end;
  const playoffTeams = num2(s?.num_playoff_teams);
  const startWeek = str2(s?.uses_playoff) === "0" ? null : num2(s?.playoff_start_week);
  const firstWeek = startWeek !== null ? weeks.find((w) => w.week === startWeek)?.start ?? null : null;
  if (startWeek !== null && (firstWeek || playoffTeams !== null)) {
    league.playoffs = {};
    if (firstWeek)
      league.playoffs.first_week = firstWeek;
    if (playoffTeams !== null)
      league.playoffs.teams = playoffTeams;
  }
  const ratify = str2(s?.trade_ratify_type).toLowerCase();
  if (ratify === "vote")
    league.trade_review = "league_vote";
  else if (ratify === "commish" || ratify === "commissioner")
    league.trade_review = "commissioner";
  else if (ratify === "none")
    league.trade_review = "none";
  const endWeek = num2(l?.end_week);
  return {
    league_key: str2(l?.league_key),
    league_name: str2(l?.name),
    season: num2(l?.season),
    current_week: num2(l?.current_week),
    league,
    card: {
      starters: slots.length,
      bench_spots: bench,
      weekly_add_limit: num2(s?.max_weekly_adds),
      waivers: str2(s?.waiver_type) || null,
      uses_faab: str2(s?.uses_faab) === "1",
      trade_deadline: ymd(s?.trade_end_date),
      playoffs: { teams: playoffTeams, start_week: startWeek, first_week: firstWeek, weeks: startWeek !== null && endWeek !== null ? endWeek - startWeek + 1 : null }
    },
    notes
  };
}
function teamStats(t) {
  const out = {};
  for (const st of arr(t?.team_stats?.stats?.stat)) {
    const id = num2(st?.stat_id);
    if (id === null)
      continue;
    const pair = MADE_ATTEMPTED[id];
    if (pair) {
      const ma = madeAttempted(st?.value);
      if (ma) {
        out[pair[0]] = ma[0];
        out[pair[1]] = ma[1];
      }
      continue;
    }
    const key = YAHOO_NBA_STATS[id]?.key;
    const v = num2(st?.value);
    if (key && v !== null && out[key] === undefined)
      out[key] = v;
  }
  const pts = num2(t?.team_points?.total);
  if (pts !== null)
    out.points = pts;
  if (out.tov === undefined && out.ast !== undefined) {
    const at = num2(arr(t?.team_stats?.stats?.stat).find((x) => num2(x?.stat_id) === 20)?.value);
    if (at !== null && at > 0) {
      out.tov = Math.round(out.ast / at);
      out.tov_from_ratio = 1;
    } else if (arr(t?.team_stats?.stats?.stat).some((x) => num2(x?.stat_id) === 20))
      out.tov_unknown = 1;
  }
  return out;
}
function dayStats(parsed) {
  const out = teamStats(content2(parsed)?.team ?? {});
  delete out.tov_from_ratio;
  delete out.tov_unknown;
  return out;
}
var PCT = [["fg_pct", "fgm", "fga"], ["ft_pct", "ftm", "fta"], ["fg3_pct", "fg3m", "fg3a"]];
function withoutToday(soFar, today) {
  const stats = {}, lost = [];
  const pctKeys = new Set(PCT.map((p) => p[0]));
  for (const [k, v] of Object.entries(soFar)) {
    if (pctKeys.has(k))
      continue;
    if (k === "points" && today.points === undefined)
      continue;
    stats[k] = Math.round((v - (today[k] ?? 0)) * 100) / 100;
  }
  for (const [pk, m, a] of PCT) {
    if (soFar[pk] === undefined)
      continue;
    if (stats[m] !== undefined && stats[a] !== undefined) {
      if (stats[a] > 0)
        stats[pk] = Math.round(stats[m] / stats[a] * 1000) / 1000;
    } else
      lost.push(pk);
  }
  return { stats, lost };
}
var playedAny = (x) => Object.entries(x).some(([k, v]) => k !== "points" && !k.endsWith("_pct") && v !== 0);
function linkedMatchup(parsed, myTeamKey, week) {
  const c = content2(parsed);
  const all = [...arr(c?.team?.matchups?.matchup), ...arr(c?.league?.scoreboard?.matchups?.matchup)];
  const mine = all.filter((m) => arr(m?.teams?.team).some((t) => str2(t?.team_key) === myTeamKey));
  const m = week !== undefined ? mine.find((x) => num2(x?.week) === week) : mine[0];
  if (!m)
    return null;
  const teams = arr(m?.teams?.team);
  const me = teams.find((t) => str2(t?.team_key) === myTeamKey);
  const opp = teams.find((t) => str2(t?.team_key) !== myTeamKey);
  const status = str2(m?.status);
  const you = me ? teamStats(me) : {};
  const them = opp ? teamStats(opp) : {};
  const started = status === "midevent" || status === "postevent";
  const notes = [];
  if (you.tov_from_ratio || them.tov_from_ratio) {
    notes.push("Yahoo sends A/T but not turnovers for this league: turnovers so far are worked out from assists and A/T (off by 1 at most).");
    delete you.tov_from_ratio;
    delete them.tov_from_ratio;
  }
  if (you.tov_unknown || them.tov_unknown) {
    notes.push("Yahoo sends A/T but not turnovers, and A/T is blank or 0: turnovers so far could not be worked out and count from 0.");
    delete you.tov_unknown;
    delete them.tov_unknown;
  }
  const blank = (x) => Object.values(x).every((v) => v === 0);
  return {
    week: num2(m?.week),
    week_start: ymd(m?.week_start),
    period_end: ymd(m?.week_end),
    status,
    opponent_team_key: opp ? str2(opp?.team_key) : null,
    opponent_name: opp ? str2(opp?.name) : null,
    so_far: started && Object.keys(you).length && Object.keys(them).length && !(blank(you) && blank(them)) ? { you, opponent: them } : null,
    notes
  };
}
function linkedStandings(parsed) {
  return arr(content2(parsed)?.league?.standings?.teams?.team).map((t) => {
    const ts = t?.team_standings ?? {};
    return {
      team_key: str2(t?.team_key),
      team: str2(t?.name),
      rank: num2(ts?.rank),
      wins: num2(ts?.outcome_totals?.wins) ?? 0,
      losses: num2(ts?.outcome_totals?.losses) ?? 0,
      ties: num2(ts?.outcome_totals?.ties) ?? 0,
      points_for: num2(ts?.points_for)
    };
  });
}
function rotoTotals(parsed, categories) {
  const nameOf = new Map(categories.map((c) => [c.stat_id, c.name]));
  return arr(content2(parsed)?.league?.standings?.teams?.team).map((t) => {
    const totals = {};
    for (const st of arr(t?.team_stats?.stats?.stat)) {
      const id = num2(st?.stat_id);
      if (id === null)
        continue;
      const pair = MADE_ATTEMPTED_TOTALS[id];
      if (pair) {
        const ma = madeAttempted(st?.value);
        if (ma) {
          totals[pair[0]] = ma[0];
          totals[pair[1]] = ma[1];
        }
        continue;
      }
      const name = nameOf.get(id);
      const v = num2(st?.value);
      if (name && v !== null)
        totals[name] = v;
    }
    return { team_key: str2(t?.team_key), team: str2(t?.name), totals };
  });
}
function scoredCategories(parsedSettings) {
  const s = content2(parsedSettings)?.league?.settings ?? {};
  return arr(s?.stat_categories?.stats?.stat).filter((c) => str2(c?.is_only_display_stat) !== "1" && str2(c?.enabled) !== "0").map((c) => ({ stat_id: num2(c?.stat_id) ?? -1, name: str2(c?.display_name) || YAHOO_NBA_STATS[num2(c?.stat_id) ?? -1]?.name || str2(c?.name) }));
}
function remainingMatchups(parsed, myTeamKey, playoffStartWeek) {
  const out = [];
  for (const m of arr(content2(parsed)?.team?.matchups?.matchup)) {
    const week = num2(m?.week);
    const start = ymd(m?.week_start);
    const status = str2(m?.status);
    if (week === null || !start || status === "postevent")
      continue;
    if (playoffStartWeek !== null && week >= playoffStartWeek)
      continue;
    if (str2(m?.is_playoffs) === "1" || str2(m?.is_consolation) === "1")
      continue;
    const opp = arr(m?.teams?.team).find((t) => str2(t?.team_key) !== myTeamKey);
    out.push({ week, week_start: start, opponent_team_key: opp ? str2(opp.team_key) : null, opponent_name: opp ? str2(opp.name) : null, status });
  }
  return out.sort((a, b) => a.week - b.week);
}
var statusWord = (code) => code || "healthy";
function statusChanges(prev, teamKey, players, now) {
  const fresh = prev && prev.team_key === teamKey && Date.parse(now) - Date.parse(prev.checked) < 30 * 86400000 ? prev : null;
  const state = { team_key: teamKey, checked: now, players: {} };
  const changes = [];
  for (const p of players) {
    const entry = { name: p.name, status: p.status_code, note: p.injury_note, news: p.has_recent_notes, seen: now };
    state.players[p.player_key] = entry;
    if (!fresh)
      continue;
    const was = fresh.players[p.player_key];
    if (!was) {
      changes.push({ name: p.name, player_key: p.player_key, from: "not on roster", to: statusWord(p.status_code), kind: "added" });
      continue;
    }
    if (was.status !== p.status_code) {
      const c = { name: p.name, player_key: p.player_key, from: statusWord(was.status), to: statusWord(p.status_code), kind: "status" };
      if (p.injury_note)
        c.injury_note = p.injury_note;
      changes.push(c);
    } else if (p.has_recent_notes && !was.news) {
      changes.push({ name: p.name, player_key: p.player_key, from: statusWord(was.status), to: statusWord(p.status_code), news: true, kind: "news" });
    }
  }
  if (fresh)
    for (const [key, was] of Object.entries(fresh.players)) {
      if (!state.players[key])
        changes.push({ name: was.name, player_key: key, from: statusWord(was.status), to: "not on roster", kind: "removed" });
    }
  return { changes, state, first_check: !fresh };
}

// src/yahoo/broker.ts
var DEFAULT_BROKER = "https://fantasy-league-history-sable.vercel.app";
function brokerBase() {
  const v = (process.env.FANTASY_ANALYST_YAHOO_BROKER ?? "").trim();
  if (v.toLowerCase() === "off")
    return null;
  const base = v || DEFAULT_BROKER;
  return /^https:\/\/[^/\s]+/.test(base) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?/.test(base) ? base.replace(/\/+$/, "") : null;
}
var brokerStartUrl = (base) => `${base}/api/plugin/yahoo/start`;
async function post(base, path, body) {
  const res = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000)
  });
  if (!res.ok) {
    const why = res.status === 401 || res.status === 400 ? "Yahoo refused it (the code was used or expired, or the sign-in was revoked): sign in again" : `HTTP ${res.status}`;
    throw new Error(`Sign-in service: ${why}.`);
  }
  const j = await res.json();
  if (!j.access_token || !j.refresh_token)
    throw new Error("Sign-in service: no token in its answer.");
  return { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Date.now() + (j.expires_in ?? 3600) * 1000 };
}
var brokerExchange = (base, code) => post(base, "/api/plugin/yahoo/token", { code });
var brokerRefresh = (base, refreshToken) => post(base, "/api/plugin/yahoo/refresh", { refresh_token: refreshToken });
async function freshViaBroker(base, t) {
  if (t.expires_at - Date.now() > 5 * 60000 && t.access_token)
    return t;
  const n = await brokerRefresh(base, t.refresh_token);
  return { ...n, refresh_token: n.refresh_token || t.refresh_token };
}

// src/yahoo/loopback.ts
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
var current = null;
var pendingLoopback = () => current;
var page = (title, body) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,"Helvetica Neue",Arial,sans-serif;max-width:34rem;margin:4rem auto;padding:0 1.5rem;color:#1d1d1f}h1{font-size:1.6rem}</style></head>
<body><h1>${title}</h1><p>${body}</p></body></html>`;
var same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
async function startLoopback(onCode, ttlMs = 30 * 60000) {
  if ((process.env.FANTASY_ANALYST_YAHOO_LOOPBACK ?? "").toLowerCase() === "off")
    return null;
  current?.close();
  const n = randomBytes(18).toString("base64url").replace(/[-_]/g, "x");
  let settle;
  const done = new Promise((ok, fail) => {
    settle = { ok, fail };
  });
  done.catch(() => {});
  let finished = false;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const send = (status, title, body) => {
      res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
      res.end(page(title, body));
    };
    if (url.pathname !== "/yahoo/callback" || finished)
      return send(404, "Nothing here", "This sign-in link is no longer waiting. Start again from your AI chat.");
    const code = url.searchParams.get("code") ?? "", got = url.searchParams.get("n") ?? "";
    if (!same(got, n) || !/^[A-Za-z0-9._~-]{4,200}$/.test(code))
      return send(400, "Sign-in not accepted", "This hand-off doesn't match the sign-in your AI chat started. Start again from your AI chat, or paste the code into it.");
    finished = true;
    try {
      await onCode(code);
      send(200, "Yahoo is connected", "You can close this tab and go back to your AI chat.");
      settle.ok();
    } catch (e) {
      send(502, "Yahoo sign-in didn't finish", "Start again from your AI chat.");
      settle.fail(e instanceof Error ? e : new Error(String(e)));
    }
    close();
  });
  const close = (signedIn = false) => {
    clearTimeout(timer);
    server.close();
    if (current === self)
      current = null;
    if (!finished) {
      finished = true;
      if (signedIn)
        settle.ok();
      else
        settle.fail(new Error("The sign-in link expired. Start again."));
    }
  };
  const timer = setTimeout(() => close(), ttlMs);
  timer.unref?.();
  try {
    await new Promise((ok, fail) => {
      server.once("error", fail);
      server.listen(0, "127.0.0.1", () => ok());
    });
  } catch {
    clearTimeout(timer);
    return null;
  }
  server.unref();
  const addr = server.address();
  const self = { port: typeof addr === "object" && addr ? addr.port : 0, n, done, close };
  current = self;
  return self;
}
var withHandoff = (startUrl, l) => `${startUrl}?port=${l.port}&n=${l.n}`;

// src/yahoo/session.ts
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
var home = () => process.env.FANTASY_ANALYST_HOME || join(homedir(), ".fantasy-analyst");
var tokenPath = () => join(home(), "yahoo-token.json");
var appPath = () => join(home(), "yahoo-app.json");
var statusPath = () => join(home(), "yahoo-status.json");
function appKeys() {
  const id = process.env.YAHOO_CLIENT_ID || process.env.YAHOO_CONSUMER_KEY;
  const secret = process.env.YAHOO_CLIENT_SECRET || process.env.YAHOO_CONSUMER_SECRET;
  if (id && secret)
    return { clientId: id, clientSecret: secret, source: "environment" };
  const f = readJson(appPath());
  if (f?.client_id && f?.client_secret)
    return { clientId: f.client_id, clientSecret: f.client_secret, source: "file" };
  return null;
}
function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}
function writePrivate(path, data) {
  mkdirSync(home(), { recursive: true, mode: 448 });
  writeFileSync(path, JSON.stringify(data, null, 2) + `
`, { mode: 384 });
  try {
    chmodSync(path, 384);
  } catch {}
}
function loadSignIn() {
  const own = readJson(tokenPath());
  if (own?.refresh_token) {
    const { via, ...tokens } = own;
    return { tokens: { ...tokens, expires_at: tokens.expires_at ?? 0 }, source: "own", via: via === "site" ? "site" : "app" };
  }
  const ext = process.env.YAHOO_OAUTH2_FILE;
  if (ext) {
    const t = readJson(ext);
    if (t?.refresh_token)
      return { tokens: { access_token: t.access_token ?? "", refresh_token: t.refresh_token, expires_at: 0 }, source: "external", via: "app" };
  }
  return null;
}
function saveSignIn(tokens, via = "app") {
  writePrivate(tokenPath(), { ...tokens, via });
}
function signOut() {
  const gone = [];
  for (const p of [tokenPath(), statusPath()])
    if (existsSync(p)) {
      rmSync(p);
      gone.push(p);
    }
  return gone;
}
function readStatus() {
  return readJson(statusPath());
}

// src/yahoo/tools.ts
var ATTRIBUTION = "Fantasy data provided by Yahoo Fantasy (https://sports.yahoo.com/fantasy/)";
var REDIRECT = "oob";

class NotSignedIn extends Error {
}
var NOT_STARTED = "Every team is 0-0 with no rank: the league may not have drafted yet, or it is inactive this season. Do not run the outlook here.";
var notStarted = (rows) => rows.length > 0 && rows.every((t) => t.wins + t.losses + t.ties === 0 && t.rank === null);
var EMPTY_ROSTER = "No players on this roster: the league may not have drafted yet, or it is inactive this season.";
var SORT_STAT = {
  MIN: 2,
  FGA: 3,
  FGM: 4,
  "FG%": 5,
  FTA: 6,
  FTM: 7,
  "FT%": 8,
  "3PA": 9,
  "3PM": 10,
  "3P%": 11,
  PTS: 12,
  OREB: 13,
  DREB: 14,
  REB: 15,
  AST: 16,
  STL: 17,
  BLK: 18,
  TO: 19,
  "A/T": 20,
  PF: 21,
  DD: 27,
  TD: 28
};
var WINDOWS = { last7: "lastweek", last30: "lastmonth", season: "season" };
var s = (type, description, extra = {}) => ({ type, description, ...extra });
var obj = (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false });
var LEAGUE = s("string", "Yahoo league key, e.g. 466.l.12345 (from yahoo_my_teams).");
var TEAM = s("string", "Yahoo team key, e.g. 466.l.12345.t.3 (from yahoo_my_teams).");
var ymd2 = (d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : undefined;
var easternToday = (now = new Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
var gameKeyOf = (leagueKey) => leagueKey.split(".l.")[0];
async function myTeams(y) {
  const teams = parseMyTeams(await y.get("/users;use_login=1/games;game_keys=nba/teams"));
  const leagues = parseMyLeagues(await y.get("/users;use_login=1/games;game_keys=nba/leagues"));
  const byKey = new Map(leagues.map((l) => [l.league_key, l]));
  return teams.map((t) => {
    const l = byKey.get(t.league_key);
    return {
      league_key: t.league_key,
      league_name: l?.name ?? t.league_key,
      team_key: t.team_key,
      team_name: t.team_name,
      teams: l?.num_teams ?? null,
      format: formatOf(l?.scoring_type ?? "") ?? l?.scoring_type ?? null,
      season: l?.season ?? null
    };
  });
}
async function leagueOf(y, leagueKey, teamKey, matchups) {
  const settings = await y.get(`/league/${assertLeagueKey(leagueKey)}/settings`);
  const weeks = parseGameWeeks(await y.get(`/game/${gameKeyOf(assertLeagueKey(leagueKey))}/game_weeks`));
  const linked = linkedLeague(settings, weeks);
  const sched = matchups ?? (teamKey ? await y.get(`/team/${assertTeamKey(teamKey)}/matchups`) : undefined);
  if (sched)
    linked.league.matchup_periods = teamPeriods(sched);
  else
    linked.notes.push("Two-week periods are Yahoo's NBA-wide weeks: pass team_key to read this league's own schedule.");
  return { settings, weeks, linked };
}
async function roster(y, teamKey, date) {
  const path = `/team/${assertTeamKey(teamKey)}/roster`;
  if (ymd2(date))
    return parseRoster(await y.get(`${path};date=${date}`));
  try {
    return parseRoster(await y.get(`${path};date=${easternToday()}`));
  } catch {
    return parseRoster(await y.get(path));
  }
}
async function allRosters(y, leagueKey) {
  const path = `/league/${assertLeagueKey(leagueKey)}/teams/roster`;
  try {
    return parseAllRosters(await y.get(`${path};date=${easternToday()}`));
  } catch {
    return parseAllRosters(await y.get(path));
  }
}
var healthyInIl = (players) => players.filter((p) => isIlSlot(p.slot) && p.status === "OK").map((p) => `${p.name} sits in an IL slot but Yahoo lists him healthy, so he counts as an active player: the roster is one over until he is moved back or someone is dropped.`);
async function withRanks(y, leagueKey, players) {
  const extra = new Map;
  for (let i = 0;i < players.length; i += 25) {
    const keys = players.slice(i, i + 25).map((p) => p.player_key).filter((k) => /^\d+\.p\.\d+$/.test(k));
    if (!keys.length)
      continue;
    const got = parseLeaguePlayers(await y.get(`/league/${assertLeagueKey(leagueKey)}/players;player_keys=${keys.join(",")};out=percent_owned,ranks`));
    for (const p of got)
      extra.set(p.player_key, p);
  }
  return players.map((p) => {
    const e = extra.get(p.player_key);
    return e ? { ...p, ranks: e.ranks, percent_owned: e.percent_owned, percent_owned_delta: e.percent_owned_delta } : p;
  });
}
var WAIT_MS = 120000;
var finishWithSite = (_site, tokens) => saveSignIn(tokens, "site");
var TOOLS = [
  {
    name: "yahoo_connection",
    description: "Whether the Yahoo connector is set up and signed in. No Yahoo call. Start here.",
    inputSchema: obj({}),
    yahoo: false,
    async run() {
      const keys = appKeys();
      const site = brokerBase();
      const sign = loadSignIn();
      const route = keys ? `your own Yahoo app (${keys.source})` : site ? "Yahoo sign-in through the League History site" : null;
      return {
        route: route ?? "none: no Yahoo app keys and the sign-in site is turned off",
        signed_in: Boolean(sign),
        next: !route ? "Fall back to reading Yahoo pages (reading-a-league.md)." : !sign ? "Call yahoo_sign_in." : "Call yahoo_my_teams."
      };
    }
  },
  {
    name: "yahoo_sign_in",
    description: "Step 1 of a one-time Yahoo sign-in: returns a link. The user opens it, signs in to Yahoo and approves read-only Fantasy Sports access. With `connects_by_itself` true the sign-in then finishes on its own (the page hands it back to this computer): call yahoo_finish_sign_in with no code, which waits for it. Otherwise, or if the user pastes a code anyway, call yahoo_finish_sign_in with the code.",
    inputSchema: obj({}),
    yahoo: false,
    async run() {
      const keys = appKeys();
      if (keys)
        return {
          url: buildAuthorizeUrl({ clientId: keys.clientId, redirectUri: REDIRECT, state: "fantasy-analyst" }),
          tell_user: "Open this link, sign in to Yahoo, approve read-only Fantasy Sports access, and paste the code Yahoo shows here."
        };
      const site = brokerBase();
      if (!site)
        throw new Error("No Yahoo sign-in route (no app keys, and the sign-in site is turned off): read Yahoo pages instead.");
      const lb = await startLoopback(async (code) => {
        finishWithSite(site, await freshViaBroker(site, await brokerExchange(site, code)));
      });
      if (lb)
        return {
          url: withHandoff(brokerStartUrl(site), lb),
          connects_by_itself: true,
          tell_user: "Open this link, sign in to Yahoo and approve read-only Fantasy Sports access. It connects by itself: come back here when the page says Yahoo is connected. If it shows a code instead, paste the code here. The site only swaps the code for your sign-in and keeps nothing."
        };
      return {
        url: brokerStartUrl(site),
        connects_by_itself: false,
        tell_user: "Open this link, sign in to Yahoo and approve read-only Fantasy Sports access. The page then shows a code: paste it here. The site only swaps the code for your sign-in and keeps nothing."
      };
    }
  },
  {
    name: "yahoo_finish_sign_in",
    description: "Step 2 of the Yahoo sign-in: exchanges the code the user pasted for a sign-in kept on this computer only (~/.fantasy-analyst, private to the user), then lists the user's NBA teams. With no code, waits (up to 2 minutes) for the sign-in to connect by itself after yahoo_sign_in returned connects_by_itself.",
    inputSchema: obj({ code: s("string", "The code Yahoo showed after approval. Leave out to wait for the sign-in to connect by itself.") }),
    yahoo: false,
    async run(args) {
      const raw = args.code === undefined || args.code === null ? "" : String(args.code).trim();
      if (!raw) {
        const lb = pendingLoopback();
        if (!lb)
          throw new Error("No sign-in is waiting: call yahoo_sign_in first, or pass the code the page showed.");
        let timer;
        const waited = await Promise.race([
          lb.done.then(() => "done"),
          new Promise((ok) => {
            timer = setTimeout(() => ok("timeout"), WAIT_MS);
          })
        ]).finally(() => clearTimeout(timer));
        if (waited === "timeout")
          return { signed_in: false, waiting: true, tell_user: "Not connected yet. Finish the Yahoo page (sign in, Agree); if it shows a code, paste it here." };
        const saved = loadSignIn();
        if (!saved)
          throw new Error("The sign-in did not save. Start again.");
        const client = new YahooClient({ tokens: saved.tokens, clientId: "site", clientSecret: "" });
        return { signed_in: true, teams: await myTeams(client) };
      }
      const code = raw;
      if (!/^[A-Za-z0-9._~-]{4,200}$/.test(code))
        throw new Error("That does not look like a Yahoo code: paste exactly what Yahoo showed.");
      const keys = appKeys();
      const site = keys ? null : brokerBase();
      if (!keys && !site)
        throw new Error("No Yahoo sign-in route.");
      const tokens = keys ? await exchangeCode({ clientId: keys.clientId, clientSecret: keys.clientSecret, redirectUri: REDIRECT, code }) : await freshViaBroker(site, await brokerExchange(site, code));
      saveSignIn(tokens, keys ? "app" : "site");
      pendingLoopback()?.close(true);
      const client = new YahooClient({ tokens, clientId: keys?.clientId ?? "site", clientSecret: keys?.clientSecret ?? "" });
      return { signed_in: true, teams: await myTeams(client) };
    }
  },
  {
    name: "yahoo_sign_out",
    description: "Deletes the Yahoo sign-in and the saved status-alert state from this computer.",
    inputSchema: obj({}),
    yahoo: false,
    async run() {
      return { removed: signOut().length > 0 };
    }
  },
  {
    name: "yahoo_my_teams",
    description: "The signed-in user's Yahoo NBA teams this season: league key, league name, team key, team name, number of teams, format. 2 Yahoo calls.",
    inputSchema: obj({}),
    yahoo: true,
    async run(_a, y) {
      return { teams: await myTeams(y) };
    }
  },
  {
    name: "yahoo_league",
    description: "A league's settings, ready for every analyze.mjs request's `league` (teams, roster_spots, slots, il_slots, format, categories or scoring, matchup_periods, season_end, playoffs, trade_review, lineup_lock) plus the rest of the league card. Pass the user's team_key so two-week periods come from this league's own schedule. Read it live each session instead of saving it. 3 Yahoo calls (2 without team_key).",
    inputSchema: obj({ league_key: LEAGUE, team_key: TEAM }, ["league_key"]),
    yahoo: true,
    async run(a, y) {
      return (await leagueOf(y, String(a.league_key), a.team_key ? String(a.team_key) : undefined)).linked;
    }
  },
  {
    name: "yahoo_roster",
    description: `One team's roster for a date (default today): each player with positions, IL slot as status "IL", the injury tag (Yahoo O -> OUT; Q, GTD, DTD and unknown codes are questionable), Yahoo's own status words and body part, and a news flag. with_ranks adds Yahoo's season rank and % rostered (for trades; 1 more call per 25 players). Use for the user's team, a trade partner or an opponent.`,
    inputSchema: obj({ team_key: TEAM, date: s("string", "YYYY-MM-DD; default today."), with_ranks: s("boolean", "Add rank and pct_rostered (trades).") }, ["team_key"]),
    yahoo: true,
    async run(a, y) {
      const teamKey = String(a.team_key);
      const r = await roster(y, teamKey, a.date);
      const players = a.with_ranks ? await withRanks(y, leagueKeyOf(teamKey), r.players) : r.players;
      const notes = players.length ? healthyInIl(players) : [EMPTY_ROSTER];
      return { team_key: r.team_key, team_name: r.team_name, roster: players.map((p) => toPlayerRef(p, { ranks: Boolean(a.with_ranks) })), notes };
    }
  },
  {
    name: "yahoo_league_rosters",
    description: "Every other team's roster in the league in one call, as the team check's `league_rosters` (team name, player names with positions, IL, injury tag; no stats). Players keep their positions and slot, so a team read here can be an opponent without losing them. Also lists the team keys, for reading one team with yahoo_roster.",
    inputSchema: obj({ league_key: LEAGUE, my_team_key: TEAM }, ["league_key", "my_team_key"]),
    yahoo: true,
    async run(a, y) {
      const all = await allRosters(y, String(a.league_key));
      return { league_rosters: toLeagueRosters(all, String(a.my_team_key)), teams: all.map((t) => ({ team_key: t.team_key, team: t.team_name, players: t.players.length })) };
    }
  },
  {
    name: "yahoo_matchup",
    description: "The user's matchup for a week (default the current one): opponent name and roster, week_start, period_end (two-week periods), and the live score banked so far for both sides as `matchup.so_far.you` / `.opponent` (made and attempted shots when Yahoo sends them). When today's games already have stats, also `so_far_before_today` (the score without today): use it, with games_left counted from today, unless every game today is final (games-left.mjs prints `today.state`). games_left still comes from skills/matchup/scripts/games-left.mjs. 2 Yahoo calls (4 during a game day).",
    inputSchema: obj({ team_key: TEAM, week: s("integer", "Matchup week number; default the current week.") }, ["team_key"]),
    yahoo: true,
    async run(a, y) {
      const teamKey = assertTeamKey(String(a.team_key));
      const week = Number.isInteger(a.week) && a.week > 0 ? Number(a.week) : undefined;
      const path = week ? `/league/${leagueKeyOf(teamKey)}/scoreboard;week=${week}` : `/league/${leagueKeyOf(teamKey)}/scoreboard`;
      const m = linkedMatchup(await y.get(path), teamKey, week);
      if (!m)
        return { found: false, note: "No matchup for this team that week (a bye, or the playoffs are over)." };
      const opp = m.opponent_team_key ? await roster(y, m.opponent_team_key) : null;
      const notes = [...m.notes];
      const today = easternToday();
      let beforeToday;
      if (m.so_far && m.status === "midevent" && m.opponent_team_key && m.week_start && m.period_end && m.week_start <= today && today <= m.period_end) {
        const tYou = dayStats(await y.get(`/team/${teamKey}/stats;type=date;date=${today}`));
        const tOpp = dayStats(await y.get(`/team/${assertTeamKey(m.opponent_team_key)}/stats;type=date;date=${today}`));
        if (playedAny(tYou) || playedAny(tOpp)) {
          const a = withoutToday(m.so_far.you, tYou), b = withoutToday(m.so_far.opponent, tOpp);
          beforeToday = { you: a.stats, opponent: b.stats };
          notes.push(`Today's games (${today}) have stats in the live score. Unless every game today is final, use so_far_before_today with games_left counted from today.`);
          const lost = [...new Set([...a.lost, ...b.lost])];
          if (lost.length)
            notes.push(`Yahoo sent only ${lost.join(", ")} (no made/attempted), so so_far_before_today leaves ${lost.length === 1 ? "it" : "them"} out.`);
        }
      }
      if (opp && opp.players.length === 0 && !m.so_far)
        notes.push(`${EMPTY_ROSTER} The matchup has no stats yet.`);
      if (m.so_far && m.so_far.you.fgm === undefined && m.so_far.you.fg_pct !== undefined)
        notes.push("Yahoo sent shooting percentages only: the live score is estimated.");
      else if (!m.so_far && m.status !== "preevent")
        notes.push("Yahoo sent no live stats for this matchup.");
      return {
        found: true,
        week: m.week,
        week_start: m.week_start,
        period_end: m.period_end,
        status: m.status,
        today,
        opponent_name: m.opponent_name,
        opponent: opp ? opp.players.map((p) => toPlayerRef(p)) : null,
        so_far: m.so_far,
        ...beforeToday ? { so_far_before_today: beforeToday } : {},
        notes
      };
    }
  },
  {
    name: "yahoo_free_agents",
    description: "Available players in the user's league, one list per sort, ready for `waiver.candidate_lists` or `matchup.daily.stream.candidate_lists`. `sorts`: category names as the league names them (each list sorted by that stat over the window) and/or \"yahoo_rank\" (Yahoo's actual rank over the window, the fallback list). Windows (checked live, issue #142): last7 = the 7 days through yesterday, last30 = the 30 days through yesterday (Yahoo's day, Pacific time), not fantasy weeks or calendar months; today's games are never in them. 25 players per list, 1 Yahoo call per list. Each player has positions, injury tag, rank, pct_rostered and whether he is on waivers.",
    inputSchema: obj({
      league_key: LEAGUE,
      sorts: s("array", 'Category names and/or "yahoo_rank".', { items: { type: "string" }, maxItems: 10 }),
      window: s("string", "last7 (default: the 7 days through yesterday), last30 (30 days through yesterday) or season.", { enum: ["last7", "last30", "season"] }),
      free_agents_only: s("boolean", "true: free agents only, no players on waivers (streaming).")
    }, ["league_key", "sorts"]),
    yahoo: true,
    async run(a, y) {
      const leagueKey = assertLeagueKey(String(a.league_key));
      const window2 = a.window in WINDOWS ? a.window : "last7";
      const status = a.free_agents_only ? "FA" : "A";
      const lists = [];
      const notes = [];
      for (const by of (Array.isArray(a.sorts) ? a.sorts : []).slice(0, 10).map(String)) {
        let sort;
        if (by === "yahoo_rank" || by === "pct_rostered")
          sort = "AR";
        else {
          const code = categoryCode(by);
          const id = code ? SORT_STAT[code] : undefined;
          if (id === undefined) {
            notes.push(`"${by}" is not a category Yahoo can sort by: skipped.`);
            continue;
          }
          sort = String(id);
          if (code === "TO" || code === "PF") {
            notes.push(`${by} is lower-is-better: a list sorted by fewest is players who have not played, so it was skipped (the other lists cover it).`);
            continue;
          }
        }
        const players = parseLeaguePlayers(await y.get(`/league/${leagueKey}/players;status=${status};sort=${sort};sort_type=${WINDOWS[window2]};count=25;out=percent_owned,ranks,ownership`));
        lists.push({
          by: sort === "AR" ? "yahoo_rank" : by,
          window: window2,
          players: players.map((p) => ({ ...toPlayerRef(p, { ranks: true }), ...p.ownership === "waivers" ? { on_waivers: true } : {} }))
        });
      }
      return { candidate_lists: lists, notes };
    }
  },
  {
    name: "yahoo_players",
    description: "Look up players by name in the league's context: Yahoo status and body part, news flag, season rank, % rostered and who has him (free agent, waivers, or which team). Up to 10 names, 1 Yahoo call each.",
    inputSchema: obj({ league_key: LEAGUE, names: s("array", "Player names.", { items: { type: "string" }, maxItems: 10 }) }, ["league_key", "names"]),
    yahoo: true,
    async run(a, y) {
      const leagueKey = assertLeagueKey(String(a.league_key));
      const out = [];
      for (const name of (Array.isArray(a.names) ? a.names : []).slice(0, 10).map(String)) {
        const q = name.replace(/[^\p{L}\p{N} .'-]/gu, "").trim();
        if (!q)
          continue;
        const found = parseLeaguePlayers(await y.get(`/league/${leagueKey}/players;search=${encodeURIComponent(q)};out=percent_owned,ranks,ownership`));
        out.push({ query: name, matches: found.slice(0, 5).map((p) => ({ ...toPlayerRef(p, { ranks: true }), owner: p.ownership === "team" ? p.owner_team_key : p.ownership })) });
      }
      return { players: out };
    }
  },
  {
    name: "yahoo_standings",
    description: "League standings: each team's rank and record (outlook `standings`, `record`). In a roto league also each team's season totals by category, ready for `league.standings` (add rosters from yahoo_league_rosters and mark your team me: true). 1 Yahoo call (2 in roto).",
    inputSchema: obj({ league_key: LEAGUE }, ["league_key"]),
    yahoo: true,
    async run(a, y) {
      const leagueKey = assertLeagueKey(String(a.league_key));
      const parsed = await y.get(`/league/${leagueKey}/standings`);
      const scoring = String(parsed?.fantasy_content?.league?.scoring_type ?? "");
      const out = { standings: linkedStandings(parsed) };
      if (notStarted(out.standings))
        out.notes = [NOT_STARTED];
      if (formatOf(scoring) === "roto") {
        const settings = await y.get(`/league/${leagueKey}/settings`);
        out.roto_totals = rotoTotals(parsed, scoredCategories(settings));
      }
      return out;
    }
  },
  {
    name: "yahoo_outlook",
    description: "Everything the outlook skill reads, in one go: the user's record, every other team's record, the remaining regular-season matchups with each opponent's name and roster, and the playoffs (teams, first week). Send the live score of the current week from yahoo_matchup as outlook.so_far. 5 Yahoo calls.",
    inputSchema: obj({ team_key: TEAM }, ["team_key"]),
    yahoo: true,
    async run(a, y) {
      const teamKey = assertTeamKey(String(a.team_key));
      const leagueKey = leagueKeyOf(teamKey);
      const sched = await y.get(`/team/${teamKey}/matchups`);
      const { linked } = await leagueOf(y, leagueKey, teamKey, sched);
      const standings = linkedStandings(await y.get(`/league/${leagueKey}/standings`));
      const remaining = remainingMatchups(sched, teamKey, linked.card.playoffs.start_week);
      const rosters = new Map((await allRosters(y, leagueKey)).map((t) => [t.team_key, t]));
      const me = standings.find((t) => t.team_key === teamKey);
      if (notStarted(standings))
        linked.notes.unshift(NOT_STARTED);
      return {
        league: linked.league,
        outlook: {
          record: me ? { wins: me.wins, losses: me.losses, ties: me.ties } : null,
          standings: standings.filter((t) => t.team_key !== teamKey).map((t) => ({ team: t.team, wins: t.wins, losses: t.losses, ties: t.ties })),
          remaining: remaining.map((m) => {
            const r = m.opponent_team_key ? rosters.get(m.opponent_team_key) : undefined;
            return { week_start: m.week_start, ...m.opponent_name ? { opponent_name: m.opponent_name } : {}, ...r ? { opponent: r.players.map((p) => toPlayerRef(p)) } : {} };
          }),
          playoffs: { teams: linked.card.playoffs.teams, first_week: linked.card.playoffs.first_week }
        },
        notes: linked.notes
      };
    }
  },
  {
    name: "yahoo_status_changes",
    description: "Status alerts for the user's own players: what changed since the last check (a new status such as O or GTD, a player back to healthy, a new Yahoo news flag, players added or dropped). The first check only records. Keeps the user's own players' status codes on this computer for at most 30 days. 1 Yahoo call.",
    inputSchema: obj({ team_key: TEAM }, ["team_key"]),
    yahoo: true,
    async run(a, y) {
      const teamKey = assertTeamKey(String(a.team_key));
      const r = await roster(y, teamKey);
      const now = new Date().toISOString();
      const file = readStatus();
      const teams = {};
      for (const [k, v] of Object.entries(file?.teams ?? {}))
        if (Date.parse(now) - Date.parse(v.checked) < 30 * 86400000)
          teams[k] = v;
      const { changes, state, first_check } = statusChanges(teams[teamKey] ?? null, teamKey, r.players, now);
      teams[teamKey] = state;
      writePrivate(statusPath(), { teams });
      return { first_check, changes, checked: state.checked, ...r.players.length ? {} : { notes: [EMPTY_ROSTER] } };
    }
  }
];
async function runTool(name, args, getter) {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool)
    throw new Error(`Unknown tool ${name}`);
  if (!tool.yahoo)
    return tool.run(args ?? {}, getter);
  if (getter)
    return { ...await tool.run(args ?? {}, getter), attribution: ATTRIBUTION };
  const keys = appKeys();
  const sign = loadSignIn();
  const site = brokerBase();
  if (!sign)
    throw new NotSignedIn(keys || site ? "Not signed in to Yahoo: call yahoo_sign_in." : "No Yahoo sign-in route: read Yahoo pages instead (reading-a-league.md).");
  let tokens = sign.tokens;
  const viaSite = sign.via === "site" || !keys;
  if (viaSite) {
    if (!site)
      throw new NotSignedIn("The Yahoo sign-in site is turned off: read Yahoo pages instead (reading-a-league.md).");
    tokens = await freshViaBroker(site, tokens);
  }
  const client = new YahooClient({ tokens, clientId: keys?.clientId ?? "site", clientSecret: keys?.clientSecret ?? "" });
  try {
    return { ...await tool.run(args ?? {}, client), attribution: ATTRIBUTION };
  } finally {
    const t = client.getTokens();
    if (t.access_token !== sign.tokens.access_token || t.refresh_token !== sign.tokens.refresh_token)
      saveSignIn(t, viaSite ? "site" : "app");
  }
}

// src/yahoo/server.ts
var SERVER = { name: "fantasy-analyst-yahoo-league-reader", title: "Yahoo league reader for Fantasy Analyst", version: "0.1.0" };
var PROTOCOL = "2025-06-18";
var send = (m) => {
  process.stdout.write(JSON.stringify(m) + `
`);
};
var reply = (id, result) => send({ jsonrpc: "2.0", id, result });
var fail = (id, code, message) => send({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
function errorText(e) {
  const msg = e instanceof Error ? e.message : String(e);
  return msg.replace(/(access_token|refresh_token|client_secret)["'=:\s]+[^\s"',&]+/gi, "$1=…").slice(0, 400);
}
async function handle(m) {
  if (m.id === undefined)
    return;
  switch (m.method) {
    case "initialize": {
      const asked = typeof m.params?.protocolVersion === "string" ? m.params.protocolVersion : PROTOCOL;
      return reply(m.id, {
        protocolVersion: asked,
        capabilities: { tools: {} },
        serverInfo: SERVER,
        instructions: "Yahoo Fantasy basketball, read-only, live. Start with yahoo_connection. Show Yahoo data only in this chat; do not save it."
      });
    }
    case "ping":
      return reply(m.id, {});
    case "tools/list":
      return reply(m.id, { tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: { readOnlyHint: !["yahoo_finish_sign_in", "yahoo_sign_out"].includes(t.name) } })) });
    case "tools/call": {
      const name = String(m.params?.name ?? "");
      if (!TOOLS.some((t) => t.name === name))
        return fail(m.id, -32602, `Unknown tool ${name}`);
      try {
        const out = await runTool(name, m.params?.arguments ?? {});
        return reply(m.id, { content: [{ type: "text", text: JSON.stringify(out) }] });
      } catch (e) {
        const text = e instanceof NotSignedIn ? e.message : `Yahoo read failed: ${errorText(e)}. Fall back to reading Yahoo pages (reading-a-league.md).`;
        return reply(m.id, { content: [{ type: "text", text }], isError: true });
      }
    }
    default:
      return fail(m.id, -32601, `Method not found: ${m.method}`);
  }
}
function serve() {
  const rl = createInterface({ input: process.stdin });
  rl.on("line", (line) => {
    if (!line.trim())
      return;
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      return fail(null, -32700, "Parse error");
    }
    handle(m).catch((e) => fail(m.id, -32603, errorText(e)));
  });
}

// src/yahoo/main.ts
serve();
