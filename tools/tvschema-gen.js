/* ==========================================================================
   Prints the input lists of the three protected BTA scripts as JS literals for
   assets/js/tvschema.js, from TradingView's translated metainfo
   (`result.metaInfo.inputs` of each tr_*.json). Run once; the output is pasted in.

     node tools/tvschema-gen.js <dir with the tr_*.json files>

   Hidden inputs are dropped, names trimmed (spaces, U+2002, U+00A0 at both ends),
   and only id, name, type, defval, options, group, inline, tooltip, min, max kept.
   tvschema.js's BOUNDS adds the min/max the metainfo lacks (the ranges Level, 0–10)
   after the pasted lists, so keep it when pasting a new output.
   ========================================================================== */
"use strict";
var fs = require("fs");
var path = require("path");

var FILES = [
  ["sessions", "tr_cb94f0a84bc748cb8237045eae2b0c20.json"],
  ["ampm", "tr_8bf2677fe2a04da7b915f4dfed9c0d13.json"],
  ["ranges", "tr_10a473690c7943a3b81b0c39dc9c5fbc.json"],
];
var KEYS = ["id", "name", "type", "defval", "options", "group", "inline", "tooltip", "min", "max"];

function trim(s) { return String(s).replace(/^[ \u2002\u00a0]+|[ \u2002\u00a0]+$/g, ""); }

function literal(input) {
  var parts = [];
  KEYS.forEach(function (k) {
    if (input[k] === undefined) return;
    var v = k === "name" ? trim(input[k]) : input[k];
    parts.push(k + ": " + (Array.isArray(v) ? "[" + v.map(function (o) { return JSON.stringify(o); }).join(", ") + "]" : JSON.stringify(v)));
  });
  return "{ " + parts.join(", ") + " }";
}

var dir = process.argv[2];
if (!dir) { console.error("usage: node tools/tvschema-gen.js <sources dir>"); process.exit(2); }
FILES.forEach(function (f) {
  var inputs = JSON.parse(fs.readFileSync(path.join(dir, f[1]), "utf8")).result.metaInfo.inputs;
  var lines = inputs.filter(function (x) { return !x.isHidden; }).map(literal);
  process.stdout.write("  var " + f[0].toUpperCase() + " = [\n    " + lines.join(",\n    ") + "\n  ];\n");
});
