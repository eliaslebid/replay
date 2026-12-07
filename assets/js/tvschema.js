/* ==========================================================================
   The five TradingView indicators' settings: each one's input list exactly as
   TradingView shows it (ids `in_0`…, names, groups, options, defaults), the
   sanitiser that turns whatever was stored into a complete values object, the
   user's own TradingView values as a one-click preset, and two colour helpers.
   The settings dialog is generated from these lists and the engines read values
   by input id.
   ========================================================================== */
(function (root) {
  "use strict";

  /* AG FX - Watermark, from its Pine source (the script's own spellings stay). */
  var WATERMARK = [
    { id: "in_0", name: "Tittle", type: "text", defval: "AG FX TRADING", group: "text" },
    { id: "in_1", name: "Subtitle", type: "text", defval: "PATIENCE  |  DISCIPLINE  |  FEARLESS", group: "text" },
    { id: "in_2", name: "Show Symbol Info", type: "bool", defval: true, group: "watermark position" },
    { id: "in_3", name: "Vertical Position", type: "text", defval: "top", options: ["top", "middle", "bottom"], group: "watermark position" },
    { id: "in_4", name: "Horizontal Position", type: "text", defval: "center", options: ["left", "center", "right"], group: "watermark position" },
    { id: "in_5", name: "Vertical Position", type: "text", defval: "bottom", options: ["top", "middle", "bottom"], group: "symbol position" },
    { id: "in_6", name: "Horizontal Position", type: "text", defval: "center", options: ["left", "center", "right"], group: "symbol position" },
    { id: "in_7", name: "Width", type: "integer", defval: 0, group: "cell size", tooltip: "The width of the cell as a % of the indicator's visual space. Optional. By default, auto-adjusts the width based on the text inside the cell. Value 0 has the same effect.", min: 0, max: 100 },
    { id: "in_8", name: "Height", type: "integer", defval: 0, group: "cell size", tooltip: "The height of the cell as a % of the indicator's visual space. Optional. By default, auto-adjusts the height based on the text inside of the cell. Value 0 has the same effect.", min: 0, max: 100 },
    { id: "in_9", name: "Title Color", type: "color", defval: "rgba(0,0,0,1)", group: "title settings" },
    { id: "in_10", name: "Title Size", type: "text", defval: "large", options: ["tiny", "small", "normal", "large", "huge", "auto"], group: "title settings" },
    { id: "in_11", name: "Title Alignment", type: "text", defval: "center", options: ["center", "left", "right"], group: "title settings" },
    { id: "in_12", name: "Subitle Color", type: "color", defval: "rgba(0,0,0,0.7)", group: "subtitle settings" },
    { id: "in_13", name: "Subtitle Size", type: "text", defval: "normal", options: ["tiny", "small", "normal", "large", "huge", "auto"], group: "subtitle settings" },
    { id: "in_14", name: "Subtitle Alignment", type: "text", defval: "center", options: ["center", "left", "right"], group: "subtitle settings" },
    { id: "in_15", name: "Subitle Color", type: "color", defval: "rgba(0,0,0,0.7)", group: "symbol settings" },
    { id: "in_16", name: "Subtitle Size", type: "text", defval: "normal", options: ["tiny", "small", "normal", "large", "huge", "auto"], group: "symbol settings" },
    { id: "in_17", name: "Subtitle Alignment", type: "text", defval: "center", options: ["center", "left", "right"], group: "symbol settings" },
    { id: "in_18", name: "Background", type: "color", defval: "rgba(33,150,243,0)", group: "background" }
  ];

  /* WICK.ED Fractals, from its Pine source, plus TradingView's Style tab (the two shapes' colour). */
  var FRACTALS = [
    { id: "in_0", name: "Periods", type: "integer", defval: 2, min: 2 },
    { id: "in_1", name: "3 or 5 Bar Fractal", type: "text", defval: "3", options: ["3", "5"] },
    { id: "style_0", name: "Down fractal", type: "color", defval: "rgba(255,255,255,0.75)", group: "Style" },
    { id: "style_1", name: "Up fractal", type: "color", defval: "rgba(255,255,255,0.75)", group: "Style" }
  ];

  /* The three BTA scripts, printed by tools/tvschema-gen.js from TradingView's metainfo
     (docs/superpowers/specs/2026-12-06-tv-indicators-sources/tr_*.json in ascm). */
  var SESSIONS = [
    { id: "in_0", name: "Opens", type: "bool", defval: false, group: "History" },
    { id: "in_1", name: "Sessions", type: "bool", defval: true, group: "History" },
    { id: "in_2", name: "Daily Open", type: "bool", defval: true, group: "Opens", inline: "OPENS_SETTINGS_LINE_1" },
    { id: "in_3", name: "", type: "color", defval: "rgba(0,0,0,0.5)", group: "Opens", inline: "OPENS_SETTINGS_LINE_1" },
    { id: "in_4", name: "Weekly Open", type: "bool", defval: false, group: "Opens", inline: "OPENS_SETTINGS_LINE_1" },
    { id: "in_5", name: "", type: "color", defval: "rgba(0,0,0,0.5)", group: "Opens", inline: "OPENS_SETTINGS_LINE_1" },
    { id: "in_6", name: "Monthly Open", type: "bool", defval: false, group: "Opens", inline: "OPENS_SETTINGS_LINE_2" },
    { id: "in_7", name: "", type: "color", defval: "rgba(0,0,0,0.5)", group: "Opens", inline: "OPENS_SETTINGS_LINE_2" },
    { id: "in_8", name: "New York Midnight", type: "bool", defval: false, group: "Opens", inline: "OPENS_SETTINGS_LINE_2" },
    { id: "in_9", name: "", type: "color", defval: "rgba(0,0,0,0.5)", group: "Opens", inline: "OPENS_SETTINGS_LINE_2" },
    { id: "in_10", name: "Previous Daily High", type: "bool", defval: false, group: "Opens", inline: "OPENS_SETTINGS_LINE_3" },
    { id: "in_11", name: "", type: "color", defval: "rgba(0,0,0,0.5)", group: "Opens", inline: "OPENS_SETTINGS_LINE_3" },
    { id: "in_12", name: "Previous Daily Low", type: "bool", defval: false, group: "Opens", inline: "OPENS_SETTINGS_LINE_3" },
    { id: "in_13", name: "", type: "color", defval: "rgba(0,0,0,0.5)", group: "Opens", inline: "OPENS_SETTINGS_LINE_3" },
    { id: "in_14", name: "Show", type: "bool", defval: true, group: "Asia", inline: "SESSION_SETTINGS_LINE_1" },
    { id: "in_15", name: "", type: "text", defval: "Border", options: ["Border", "Highs & Lows", "All"], group: "Asia", inline: "SESSION_SETTINGS_LINE_1" },
    { id: "in_16", name: "Title", type: "color", defval: "rgba(0,0,0,1)", group: "Asia", inline: "SESSION_SETTINGS_LINE_2" },
    { id: "in_17", name: "Background", type: "color", defval: "rgba(255,152,0,0.05)", group: "Asia", inline: "SESSION_SETTINGS_LINE_2" },
    { id: "in_18", name: "Border", type: "color", defval: "rgba(0,0,0,0)", group: "Asia", inline: "SESSION_SETTINGS_LINE_3" },
    { id: "in_19", name: "", type: "integer", defval: 1, options: [1, 2, 3], group: "Asia", inline: "SESSION_SETTINGS_LINE_3" },
    { id: "in_20", name: "", type: "text", defval: "Dotted", options: ["Solid", "Dotted", "Dashed"], group: "Asia", inline: "SESSION_SETTINGS_LINE_3" },
    { id: "in_21", name: "Highs & Lows", type: "color", defval: "rgba(255,152,0,1)", group: "Asia", inline: "SESSION_SETTINGS_LINE_4" },
    { id: "in_22", name: "", type: "integer", defval: 1, options: [1, 2, 3], group: "Asia", inline: "SESSION_SETTINGS_LINE_4" },
    { id: "in_23", name: "", type: "text", defval: "Solid", options: ["Solid", "Dotted", "Dashed"], group: "Asia", inline: "SESSION_SETTINGS_LINE_4" },
    { id: "in_24", name: "Show", type: "bool", defval: true, group: "Pre-London Frankfurt", inline: "SESSION_SETTINGS_LINE_1" },
    { id: "in_25", name: "", type: "text", defval: "Border", options: ["Border", "Highs & Lows", "All"], group: "Pre-London Frankfurt", inline: "SESSION_SETTINGS_LINE_1" },
    { id: "in_26", name: "Title", type: "color", defval: "rgba(0,0,0,0)", group: "Pre-London Frankfurt", inline: "SESSION_SETTINGS_LINE_2" },
    { id: "in_27", name: "Background", type: "color", defval: "rgba(244,67,54,0.05)", group: "Pre-London Frankfurt", inline: "SESSION_SETTINGS_LINE_2" },
    { id: "in_28", name: "Border", type: "color", defval: "rgba(0,0,0,0)", group: "Pre-London Frankfurt", inline: "SESSION_SETTINGS_LINE_3" },
    { id: "in_29", name: "", type: "integer", defval: 1, options: [1, 2, 3], group: "Pre-London Frankfurt", inline: "SESSION_SETTINGS_LINE_3" },
    { id: "in_30", name: "", type: "text", defval: "Dotted", options: ["Solid", "Dotted", "Dashed"], group: "Pre-London Frankfurt", inline: "SESSION_SETTINGS_LINE_3" },
    { id: "in_31", name: "Highs & Lows", type: "color", defval: "rgba(244,67,54,1)", group: "Pre-London Frankfurt", inline: "SESSION_SETTINGS_LINE_4" },
    { id: "in_32", name: "", type: "integer", defval: 1, options: [1, 2, 3], group: "Pre-London Frankfurt", inline: "SESSION_SETTINGS_LINE_4" },
    { id: "in_33", name: "", type: "text", defval: "Solid", options: ["Solid", "Dotted", "Dashed"], group: "Pre-London Frankfurt", inline: "SESSION_SETTINGS_LINE_4" },
    { id: "in_34", name: "Show", type: "bool", defval: true, group: "Pre-New York London", inline: "SESSION_SETTINGS_LINE_1" },
    { id: "in_35", name: "", type: "text", defval: "Border", options: ["Border", "Highs & Lows", "All"], group: "Pre-New York London", inline: "SESSION_SETTINGS_LINE_1" },
    { id: "in_36", name: "Title", type: "color", defval: "rgba(0,0,0,1)", group: "Pre-New York London", inline: "SESSION_SETTINGS_LINE_2" },
    { id: "in_37", name: "Background", type: "color", defval: "rgba(33,150,243,0.05)", group: "Pre-New York London", inline: "SESSION_SETTINGS_LINE_2" },
    { id: "in_38", name: "Border", type: "color", defval: "rgba(0,0,0,0)", group: "Pre-New York London", inline: "SESSION_SETTINGS_LINE_3" },
    { id: "in_39", name: "", type: "integer", defval: 1, options: [1, 2, 3], group: "Pre-New York London", inline: "SESSION_SETTINGS_LINE_3" },
    { id: "in_40", name: "", type: "text", defval: "Dotted", options: ["Solid", "Dotted", "Dashed"], group: "Pre-New York London", inline: "SESSION_SETTINGS_LINE_3" },
    { id: "in_41", name: "Highs & Lows", type: "color", defval: "rgba(33,150,243,1)", group: "Pre-New York London", inline: "SESSION_SETTINGS_LINE_4" },
    { id: "in_42", name: "", type: "integer", defval: 1, options: [1, 2, 3], group: "Pre-New York London", inline: "SESSION_SETTINGS_LINE_4" },
    { id: "in_43", name: "", type: "text", defval: "Solid", options: ["Solid", "Dotted", "Dashed"], group: "Pre-New York London", inline: "SESSION_SETTINGS_LINE_4" },
    { id: "in_44", name: "Show", type: "bool", defval: false, group: "London", inline: "SESSION_SETTINGS_LINE_1" },
    { id: "in_45", name: "", type: "text", defval: "Border", options: ["Border", "Highs & Lows", "All"], group: "London", inline: "SESSION_SETTINGS_LINE_1" },
    { id: "in_46", name: "Title", type: "color", defval: "rgba(0,0,0,1)", group: "London", inline: "SESSION_SETTINGS_LINE_2" },
    { id: "in_47", name: "Background", type: "color", defval: "rgba(33,150,243,0.05)", group: "London", inline: "SESSION_SETTINGS_LINE_2" },
    { id: "in_48", name: "Border", type: "color", defval: "rgba(0,0,0,0)", group: "London", inline: "SESSION_SETTINGS_LINE_3" },
    { id: "in_49", name: "", type: "integer", defval: 1, options: [1, 2, 3], group: "London", inline: "SESSION_SETTINGS_LINE_3" },
    { id: "in_50", name: "", type: "text", defval: "Dotted", options: ["Solid", "Dotted", "Dashed"], group: "London", inline: "SESSION_SETTINGS_LINE_3" },
    { id: "in_51", name: "Highs & Lows", type: "color", defval: "rgba(255,255,255,1)", group: "London", inline: "SESSION_SETTINGS_LINE_4" },
    { id: "in_52", name: "", type: "integer", defval: 1, options: [1, 2, 3], group: "London", inline: "SESSION_SETTINGS_LINE_4" },
    { id: "in_53", name: "", type: "text", defval: "Solid", options: ["Solid", "Dotted", "Dashed"], group: "London", inline: "SESSION_SETTINGS_LINE_4" },
    { id: "in_54", name: "Show", type: "bool", defval: true, group: "New York", inline: "SESSION_SETTINGS_LINE_1" },
    { id: "in_55", name: "", type: "text", defval: "Border", options: ["Border", "Highs & Lows", "All"], group: "New York", inline: "SESSION_SETTINGS_LINE_1" },
    { id: "in_56", name: "Title", type: "color", defval: "rgba(0,0,0,1)", group: "New York", inline: "SESSION_SETTINGS_LINE_2" },
    { id: "in_57", name: "Background", type: "color", defval: "rgba(103,58,183,0.05)", group: "New York", inline: "SESSION_SETTINGS_LINE_2" },
    { id: "in_58", name: "Border", type: "color", defval: "rgba(0,0,0,0)", group: "New York", inline: "SESSION_SETTINGS_LINE_3" },
    { id: "in_59", name: "", type: "integer", defval: 1, options: [1, 2, 3], group: "New York", inline: "SESSION_SETTINGS_LINE_3" },
    { id: "in_60", name: "", type: "text", defval: "Dotted", options: ["Solid", "Dotted", "Dashed"], group: "New York", inline: "SESSION_SETTINGS_LINE_3" },
    { id: "in_61", name: "Highs & Lows", type: "color", defval: "rgba(103,58,183,1)", group: "New York", inline: "SESSION_SETTINGS_LINE_4" },
    { id: "in_62", name: "", type: "integer", defval: 1, options: [1, 2, 3], group: "New York", inline: "SESSION_SETTINGS_LINE_4" },
    { id: "in_63", name: "", type: "text", defval: "Solid", options: ["Solid", "Dotted", "Dashed"], group: "New York", inline: "SESSION_SETTINGS_LINE_4" }
  ];
  var AMPM = [
    { id: "in_0", name: "Opens", type: "bool", defval: false, group: "History" },
    { id: "in_1", name: "Sessions", type: "bool", defval: true, group: "History" },
    { id: "in_2", name: "Daily Open", type: "bool", defval: true, group: "Opens", inline: "OPENS_SETTINGS_LINE_1" },
    { id: "in_3", name: "", type: "color", defval: "rgba(0,0,0,0.5)", group: "Opens", inline: "OPENS_SETTINGS_LINE_1" },
    { id: "in_4", name: "Weekly Open", type: "bool", defval: false, group: "Opens", inline: "OPENS_SETTINGS_LINE_1" },
    { id: "in_5", name: "", type: "color", defval: "rgba(0,0,0,0.5)", group: "Opens", inline: "OPENS_SETTINGS_LINE_1" },
    { id: "in_6", name: "Monthly Open", type: "bool", defval: false, group: "Opens", inline: "OPENS_SETTINGS_LINE_2" },
    { id: "in_7", name: "", type: "color", defval: "rgba(0,0,0,0.5)", group: "Opens", inline: "OPENS_SETTINGS_LINE_2" },
    { id: "in_8", name: "New York Midnight", type: "bool", defval: false, group: "Opens", inline: "OPENS_SETTINGS_LINE_2" },
    { id: "in_9", name: "", type: "color", defval: "rgba(0,0,0,0.5)", group: "Opens", inline: "OPENS_SETTINGS_LINE_2" },
    { id: "in_10", name: "Previous Daily High", type: "bool", defval: false, group: "Opens", inline: "OPENS_SETTINGS_LINE_3" },
    { id: "in_11", name: "", type: "color", defval: "rgba(0,0,0,0.5)", group: "Opens", inline: "OPENS_SETTINGS_LINE_3" },
    { id: "in_12", name: "Previous Daily Low", type: "bool", defval: false, group: "Opens", inline: "OPENS_SETTINGS_LINE_3" },
    { id: "in_13", name: "", type: "color", defval: "rgba(0,0,0,0.5)", group: "Opens", inline: "OPENS_SETTINGS_LINE_3" },
    { id: "in_14", name: "Show", type: "bool", defval: true, group: "AM", inline: "SESSION_SETTINGS_LINE_1" },
    { id: "in_15", name: "", type: "text", defval: "Border", options: ["Border", "Highs & Lows", "All"], group: "AM", inline: "SESSION_SETTINGS_LINE_1" },
    { id: "in_16", name: "Title", type: "color", defval: "rgba(0,0,0,1)", group: "AM", inline: "SESSION_SETTINGS_LINE_2" },
    { id: "in_17", name: "Background", type: "color", defval: "rgba(55,152,0,0)", group: "AM", inline: "SESSION_SETTINGS_LINE_2" },
    { id: "in_18", name: "Border", type: "color", defval: "rgba(0,0,0,1)", group: "AM", inline: "SESSION_SETTINGS_LINE_3" },
    { id: "in_19", name: "", type: "integer", defval: 1, options: [1, 2, 3], group: "AM", inline: "SESSION_SETTINGS_LINE_3" },
    { id: "in_20", name: "", type: "text", defval: "Dotted", options: ["Solid", "Dotted", "Dashed"], group: "AM", inline: "SESSION_SETTINGS_LINE_3" },
    { id: "in_21", name: "Highs & Lows", type: "color", defval: "rgba(55,152,0,1)", group: "AM", inline: "SESSION_SETTINGS_LINE_4" },
    { id: "in_22", name: "", type: "integer", defval: 1, options: [1, 2, 3], group: "AM", inline: "SESSION_SETTINGS_LINE_4" },
    { id: "in_23", name: "", type: "text", defval: "Solid", options: ["Solid", "Dotted", "Dashed"], group: "AM", inline: "SESSION_SETTINGS_LINE_4" },
    { id: "in_24", name: "Show", type: "bool", defval: true, group: "AM OTT", inline: "SESSION_SETTINGS_LINE_1" },
    { id: "in_25", name: "", type: "text", defval: "Border", options: ["Border", "Highs & Lows", "All"], group: "AM OTT", inline: "SESSION_SETTINGS_LINE_1" },
    { id: "in_26", name: "Title", type: "color", defval: "rgba(0,0,0,0)", group: "AM OTT", inline: "SESSION_SETTINGS_LINE_2" },
    { id: "in_27", name: "Background", type: "color", defval: "rgba(255,152,0,0.05)", group: "AM OTT", inline: "SESSION_SETTINGS_LINE_2" },
    { id: "in_28", name: "Border", type: "color", defval: "rgba(0,0,0,0)", group: "AM OTT", inline: "SESSION_SETTINGS_LINE_3" },
    { id: "in_29", name: "", type: "integer", defval: 1, options: [1, 2, 3], group: "AM OTT", inline: "SESSION_SETTINGS_LINE_3" },
    { id: "in_30", name: "", type: "text", defval: "Dotted", options: ["Solid", "Dotted", "Dashed"], group: "AM OTT", inline: "SESSION_SETTINGS_LINE_3" },
    { id: "in_31", name: "Highs & Lows", type: "color", defval: "rgba(255,152,0,1)", group: "AM OTT", inline: "SESSION_SETTINGS_LINE_4" },
    { id: "in_32", name: "", type: "integer", defval: 1, options: [1, 2, 3], group: "AM OTT", inline: "SESSION_SETTINGS_LINE_4" },
    { id: "in_33", name: "", type: "text", defval: "Solid", options: ["Solid", "Dotted", "Dashed"], group: "AM OTT", inline: "SESSION_SETTINGS_LINE_4" },
    { id: "in_34", name: "Show", type: "bool", defval: true, group: "Lunch", inline: "SESSION_SETTINGS_LINE_1" },
    { id: "in_35", name: "", type: "text", defval: "Border", options: ["Border", "Highs & Lows", "All"], group: "Lunch", inline: "SESSION_SETTINGS_LINE_1" },
    { id: "in_36", name: "Title", type: "color", defval: "rgba(0,0,0,1)", group: "Lunch", inline: "SESSION_SETTINGS_LINE_2" },
    { id: "in_37", name: "Background", type: "color", defval: "rgba(242,54,69,0.05)", group: "Lunch", inline: "SESSION_SETTINGS_LINE_2" },
    { id: "in_38", name: "Border", type: "color", defval: "rgba(255,255,225,1)", group: "Lunch", inline: "SESSION_SETTINGS_LINE_3" },
    { id: "in_39", name: "", type: "integer", defval: 1, options: [1, 2, 3], group: "Lunch", inline: "SESSION_SETTINGS_LINE_3" },
    { id: "in_40", name: "", type: "text", defval: "Dotted", options: ["Solid", "Dotted", "Dashed"], group: "Lunch", inline: "SESSION_SETTINGS_LINE_3" },
    { id: "in_41", name: "Highs & Lows", type: "color", defval: "rgba(33,150,243,1)", group: "Lunch", inline: "SESSION_SETTINGS_LINE_4" },
    { id: "in_42", name: "", type: "integer", defval: 1, options: [1, 2, 3], group: "Lunch", inline: "SESSION_SETTINGS_LINE_4" },
    { id: "in_43", name: "", type: "text", defval: "Solid", options: ["Solid", "Dotted", "Dashed"], group: "Lunch", inline: "SESSION_SETTINGS_LINE_4" },
    { id: "in_44", name: "Show", type: "bool", defval: true, group: "PM", inline: "SESSION_SETTINGS_LINE_1" },
    { id: "in_45", name: "", type: "text", defval: "Border", options: ["Border", "Highs & Lows", "All"], group: "PM", inline: "SESSION_SETTINGS_LINE_1" },
    { id: "in_46", name: "Title", type: "color", defval: "rgba(0,0,0,1)", group: "PM", inline: "SESSION_SETTINGS_LINE_2" },
    { id: "in_47", name: "Background", type: "color", defval: "rgba(255,255,255,0)", group: "PM", inline: "SESSION_SETTINGS_LINE_2" },
    { id: "in_48", name: "Border", type: "color", defval: "rgba(0,0,0,1)", group: "PM", inline: "SESSION_SETTINGS_LINE_3" },
    { id: "in_49", name: "", type: "integer", defval: 1, options: [1, 2, 3], group: "PM", inline: "SESSION_SETTINGS_LINE_3" },
    { id: "in_50", name: "", type: "text", defval: "Dotted", options: ["Solid", "Dotted", "Dashed"], group: "PM", inline: "SESSION_SETTINGS_LINE_3" },
    { id: "in_51", name: "Highs & Lows", type: "color", defval: "rgba(255,255,255,1)", group: "PM", inline: "SESSION_SETTINGS_LINE_4" },
    { id: "in_52", name: "", type: "integer", defval: 1, options: [1, 2, 3], group: "PM", inline: "SESSION_SETTINGS_LINE_4" },
    { id: "in_53", name: "", type: "text", defval: "Solid", options: ["Solid", "Dotted", "Dashed"], group: "PM", inline: "SESSION_SETTINGS_LINE_4" },
    { id: "in_54", name: "Show", type: "bool", defval: true, group: "PM OTT", inline: "SESSION_SETTINGS_LINE_1" },
    { id: "in_55", name: "", type: "text", defval: "Border", options: ["Border", "Highs & Lows", "All"], group: "PM OTT", inline: "SESSION_SETTINGS_LINE_1" },
    { id: "in_56", name: "Title", type: "color", defval: "rgba(0,0,0,0)", group: "PM OTT", inline: "SESSION_SETTINGS_LINE_2" },
    { id: "in_57", name: "Background", type: "color", defval: "rgba(255,152,0,0.05)", group: "PM OTT", inline: "SESSION_SETTINGS_LINE_2" },
    { id: "in_58", name: "Border", type: "color", defval: "rgba(0,0,0,0)", group: "PM OTT", inline: "SESSION_SETTINGS_LINE_3" },
    { id: "in_59", name: "", type: "integer", defval: 1, options: [1, 2, 3], group: "PM OTT", inline: "SESSION_SETTINGS_LINE_3" },
    { id: "in_60", name: "", type: "text", defval: "Dotted", options: ["Solid", "Dotted", "Dashed"], group: "PM OTT", inline: "SESSION_SETTINGS_LINE_3" },
    { id: "in_61", name: "Highs & Lows", type: "color", defval: "rgba(255,152,0,1)", group: "PM OTT", inline: "SESSION_SETTINGS_LINE_4" },
    { id: "in_62", name: "", type: "integer", defval: 1, options: [1, 2, 3], group: "PM OTT", inline: "SESSION_SETTINGS_LINE_4" },
    { id: "in_63", name: "", type: "text", defval: "Solid", options: ["Solid", "Dotted", "Dashed"], group: "PM OTT", inline: "SESSION_SETTINGS_LINE_4" }
  ];
  var RANGES = [
    { id: "in_0", name: "Show", type: "bool", defval: false, group: "History" },
    { id: "in_1", name: "Show", type: "bool", defval: true, group: "Asia", inline: "RANGE_SETTINGS_LINE_1" },
    { id: "in_2", name: "", type: "text", defval: "Border", options: ["Border", "Highs & Lows", "All"], group: "Asia", inline: "RANGE_SETTINGS_LINE_1" },
    { id: "in_3", name: "", type: "text", defval: "Wicks", options: ["Wicks", "Bodies"], group: "Asia", inline: "RANGE_SETTINGS_LINE_1" },
    { id: "in_4", name: "Title", type: "color", defval: "rgba(0,0,0,1)", group: "Asia", inline: "RANGE_SETTINGS_LINE_2" },
    { id: "in_5", name: "Background", type: "color", defval: "rgba(255,152,0,0.05)", group: "Asia", inline: "RANGE_SETTINGS_LINE_2" },
    { id: "in_6", name: "Border", type: "color", defval: "rgba(0,0,0,0)", group: "Asia", inline: "RANGE_SETTINGS_LINE_3" },
    { id: "in_7", name: "", type: "integer", defval: 1, options: [1, 2, 3], group: "Asia", inline: "RANGE_SETTINGS_LINE_3" },
    { id: "in_8", name: "", type: "text", defval: "Dotted", options: ["Solid", "Dotted", "Dashed"], group: "Asia", inline: "RANGE_SETTINGS_LINE_3" },
    { id: "in_9", name: "Highs & Lows", type: "color", defval: "rgba(255,152,0,1)", group: "Asia", inline: "RANGE_SETTINGS_LINE_4" },
    { id: "in_10", name: "", type: "integer", defval: 1, options: [1, 2, 3], group: "Asia", inline: "RANGE_SETTINGS_LINE_4" },
    { id: "in_11", name: "", type: "text", defval: "Solid", options: ["Solid", "Dotted", "Dashed"], group: "Asia", inline: "RANGE_SETTINGS_LINE_4" },
    { id: "in_12", name: "Level", type: "integer", defval: 4, group: "Asia", inline: "RANGE_SETTINGS_LINE_5" },
    { id: "in_13", name: "0.5 Deviations", type: "bool", defval: true, group: "Asia", inline: "RANGE_SETTINGS_LINE_6" },
    { id: "in_14", name: "", type: "color", defval: "rgba(0,0,0,0.5)", group: "Asia", inline: "RANGE_SETTINGS_LINE_6" },
    { id: "in_15", name: "", type: "text", defval: "Dotted", options: ["Solid", "Dotted", "Dashed"], group: "Asia", inline: "RANGE_SETTINGS_LINE_6" },
    { id: "in_16", name: "1.0 Deviations", type: "bool", defval: true, group: "Asia", inline: "RANGE_SETTINGS_LINE_7" },
    { id: "in_17", name: "", type: "color", defval: "rgba(0,0,0,1)", group: "Asia", inline: "RANGE_SETTINGS_LINE_7" },
    { id: "in_18", name: "", type: "text", defval: "Solid", options: ["Solid", "Dotted", "Dashed"], group: "Asia", inline: "RANGE_SETTINGS_LINE_7" },
    { id: "in_19", name: "Show", type: "bool", defval: true, group: "CBDR", inline: "RANGE_SETTINGS_LINE_1" },
    { id: "in_20", name: "", type: "text", defval: "Border", options: ["Border", "Highs & Lows", "All"], group: "CBDR", inline: "RANGE_SETTINGS_LINE_1" },
    { id: "in_21", name: "", type: "text", defval: "Wicks", options: ["Wicks", "Bodies"], group: "CBDR", inline: "RANGE_SETTINGS_LINE_1" },
    { id: "in_22", name: "Title", type: "color", defval: "rgba(0,0,0,1)", group: "CBDR", inline: "RANGE_SETTINGS_LINE_2" },
    { id: "in_23", name: "Background", type: "color", defval: "rgba(244,67,54,0.05)", group: "CBDR", inline: "RANGE_SETTINGS_LINE_2" },
    { id: "in_24", name: "Border", type: "color", defval: "rgba(0,0,0,0)", group: "CBDR", inline: "RANGE_SETTINGS_LINE_3" },
    { id: "in_25", name: "", type: "integer", defval: 1, options: [1, 2, 3], group: "CBDR", inline: "RANGE_SETTINGS_LINE_3" },
    { id: "in_26", name: "", type: "text", defval: "Dotted", options: ["Solid", "Dotted", "Dashed"], group: "CBDR", inline: "RANGE_SETTINGS_LINE_3" },
    { id: "in_27", name: "Highs & Lows", type: "color", defval: "rgba(244,67,54,1)", group: "CBDR", inline: "RANGE_SETTINGS_LINE_4" },
    { id: "in_28", name: "", type: "integer", defval: 1, options: [1, 2, 3], group: "CBDR", inline: "RANGE_SETTINGS_LINE_4" },
    { id: "in_29", name: "", type: "text", defval: "Solid", options: ["Solid", "Dotted", "Dashed"], group: "CBDR", inline: "RANGE_SETTINGS_LINE_4" },
    { id: "in_30", name: "Level", type: "integer", defval: 4, group: "CBDR", inline: "RANGE_SETTINGS_LINE_5" },
    { id: "in_31", name: "0.5 Deviations", type: "bool", defval: true, group: "CBDR", inline: "RANGE_SETTINGS_LINE_6" },
    { id: "in_32", name: "", type: "color", defval: "rgba(0,0,0,0.5)", group: "CBDR", inline: "RANGE_SETTINGS_LINE_6" },
    { id: "in_33", name: "", type: "text", defval: "Dotted", options: ["Solid", "Dotted", "Dashed"], group: "CBDR", inline: "RANGE_SETTINGS_LINE_6" },
    { id: "in_34", name: "1.0 Deviations", type: "bool", defval: true, group: "CBDR", inline: "RANGE_SETTINGS_LINE_7" },
    { id: "in_35", name: "", type: "color", defval: "rgba(0,0,0,1)", group: "CBDR", inline: "RANGE_SETTINGS_LINE_7" },
    { id: "in_36", name: "", type: "text", defval: "Solid", options: ["Solid", "Dotted", "Dashed"], group: "CBDR", inline: "RANGE_SETTINGS_LINE_7" },
    { id: "in_37", name: "Show", type: "bool", defval: false, group: "Flout", inline: "RANGE_SETTINGS_LINE_1" },
    { id: "in_38", name: "", type: "text", defval: "Border", options: ["Border", "Highs & Lows", "All"], group: "Flout", inline: "RANGE_SETTINGS_LINE_1" },
    { id: "in_39", name: "", type: "text", defval: "Wicks", options: ["Wicks", "Bodies"], group: "Flout", inline: "RANGE_SETTINGS_LINE_1" },
    { id: "in_40", name: "Title", type: "color", defval: "rgba(0,0,0,1)", group: "Flout", inline: "RANGE_SETTINGS_LINE_2" },
    { id: "in_41", name: "Background", type: "color", defval: "rgba(33,150,243,0.05)", group: "Flout", inline: "RANGE_SETTINGS_LINE_2" },
    { id: "in_42", name: "Border", type: "color", defval: "rgba(0,0,0,0)", group: "Flout", inline: "RANGE_SETTINGS_LINE_3" },
    { id: "in_43", name: "", type: "integer", defval: 1, options: [1, 2, 3], group: "Flout", inline: "RANGE_SETTINGS_LINE_3" },
    { id: "in_44", name: "", type: "text", defval: "Dotted", options: ["Solid", "Dotted", "Dashed"], group: "Flout", inline: "RANGE_SETTINGS_LINE_3" },
    { id: "in_45", name: "Highs & Lows", type: "color", defval: "rgba(33,150,243,1)", group: "Flout", inline: "RANGE_SETTINGS_LINE_4" },
    { id: "in_46", name: "", type: "integer", defval: 1, options: [1, 2, 3], group: "Flout", inline: "RANGE_SETTINGS_LINE_4" },
    { id: "in_47", name: "", type: "text", defval: "Solid", options: ["Solid", "Dotted", "Dashed"], group: "Flout", inline: "RANGE_SETTINGS_LINE_4" },
    { id: "in_48", name: "Level", type: "integer", defval: 4, group: "Flout", inline: "RANGE_SETTINGS_LINE_5" },
    { id: "in_49", name: "0.5 Deviations", type: "bool", defval: true, group: "Flout", inline: "RANGE_SETTINGS_LINE_6" },
    { id: "in_50", name: "", type: "color", defval: "rgba(0,0,0,0.5)", group: "Flout", inline: "RANGE_SETTINGS_LINE_6" },
    { id: "in_51", name: "", type: "text", defval: "Dotted", options: ["Solid", "Dotted", "Dashed"], group: "Flout", inline: "RANGE_SETTINGS_LINE_6" },
    { id: "in_52", name: "1.0 Deviations", type: "bool", defval: true, group: "Flout", inline: "RANGE_SETTINGS_LINE_7" },
    { id: "in_53", name: "", type: "color", defval: "rgba(0,0,0,1)", group: "Flout", inline: "RANGE_SETTINGS_LINE_7" },
    { id: "in_54", name: "", type: "text", defval: "Solid", options: ["Solid", "Dotted", "Dashed"], group: "Flout", inline: "RANGE_SETTINGS_LINE_7" },
    { id: "in_55", name: "Enable", type: "bool", defval: false, group: "Prioritization", inline: "RANGE_SETTINGS_LINE_1", tooltip: "This enables prioritization behaviour. Algorithm will start at New York Midnight after all ranges drawn. It chooses most relevant range in next order CBDR -> Asia -> Flout if one of range fit into in range limits. Range will be drawn nevertheless it enabled or not." },
    { id: "in_56", name: "CBDR", type: "float", defval: 15, group: "Prioritization", inline: "RANGE_SETTINGS_LINE_2" },
    { id: "in_57", name: "-", type: "float", defval: 40, group: "Prioritization", inline: "RANGE_SETTINGS_LINE_2" },
    { id: "in_58", name: "Asia", type: "float", defval: 20, group: "Prioritization", inline: "RANGE_SETTINGS_LINE_3" },
    { id: "in_59", name: "-", type: "float", defval: 40, group: "Prioritization", inline: "RANGE_SETTINGS_LINE_3" },
    { id: "in_60", name: "Flout", type: "float", defval: 40, group: "Prioritization", inline: "RANGE_SETTINGS_LINE_4" }
  ];

  /* Bounds TradingView's metainfo leaves open, applied over the generated lists so a regeneration
     keeps them: a ranges Level draws 8 lines per step, so an unbounded one can hang the page. */
  var BOUNDS = { in_12: [0, 10], in_30: [0, 10], in_48: [0, 10] };
  RANGES.forEach(function (x) {
    var b = BOUNDS[x.id];
    if (b) { x.min = b[0]; x.max = b[1]; }
  });

  var BTA = "https://www.tradingview.com/u/beyondtechnicalanalysis/#published-scripts";
  var BTA_NOTE = "Reimplemented from the indicator's observed behaviour; not the author's code.";
  var LIST = [
    { id: "watermark", name: "AG FX - Watermark", author: "AGFXTRADING",
      url: "https://www.tradingview.com/script/1n1Zab32-AG-FX-Watermark/", note: "", inputs: WATERMARK },
    { id: "fractals", name: "WICK.ED Fractals", author: "mit-wick",
      url: "https://www.tradingview.com/script/2o70sh19-WICK-ED-Fractals/", note: "", inputs: FRACTALS },
    { id: "ampm", name: "BTA Trading Indicies AM / PM", author: "beyondtechnicalanalysis", url: BTA, note: BTA_NOTE, inputs: AMPM },
    { id: "sessions", name: "BTA Trading Sessions / Opens", author: "beyondtechnicalanalysis",
      url: "https://www.tradingview.com/script/tZy3045w-bta-trading-sessions-opens/", note: BTA_NOTE, inputs: SESSIONS },
    { id: "ranges", name: "BTA Trading Ranges", author: "beyondtechnicalanalysis", url: BTA, note: BTA_NOTE, inputs: RANGES }
  ];

  /* The user's own TradingView values, on top of the defaults. */
  var PRESET = {
    watermark: { in_0: "1% PER TRADE PLAN", in_1: "AND 100% PATIENCE" },
    fractals: { style_0: "rgba(0,0,0,0.07)", style_1: "rgba(0,0,0,0.07)" },
    ampm: {},
    sessions: { in_1: false, in_3: "rgba(109,129,150,0.5)", in_5: "rgba(109,129,150,0.5)", in_7: "rgba(109,129,150,0.5)",
      in_9: "rgba(109,129,150,0.5)", in_11: "rgba(109,129,150,0.5)", in_13: "rgba(109,129,150,0.5)",
      in_4: true, in_6: true, in_8: true, in_10: true, in_12: true, in_17: "rgba(255,235,59,0.05)",
      in_19: 2, in_20: "Solid", in_21: "rgba(255,152,0,0)", in_24: false, in_34: false, in_44: true,
      in_49: 2, in_50: "Solid", in_59: 2, in_60: "Solid", in_61: "rgba(103,58,183,0)" },
    ranges: { in_4: "rgba(0,0,0,0)", in_6: "rgba(217,4,181,0.4)", in_7: 2, in_8: "Solid",
      in_9: "rgba(242,189,205,0.71)", in_10: 2, in_12: 1, in_19: false }
  };

  var TEXT_MAX = 200;

  function byId(id) {
    for (var i = 0; i < LIST.length; i++) if (LIST[i].id === id) return LIST[i];
    return null;
  }
  function defaults(id) {
    var out = {};
    byId(id).inputs.forEach(function (x) { out[x.id] = x.defval; });
    return out;
  }

  function rgba(r, g, b, a) { return "rgba(" + r + "," + g + "," + b + "," + a + ")"; }
  /* `rgba(r, g, b, a)` or `#rrggbb` → { r, g, b, a }; anything else (or out of range) → null. */
  function parseColor(str) {
    if (typeof str !== "string") return null;
    var s = str.trim(), m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(s);
    if (m) return { r: parseInt(m[1], 16), g: parseInt(m[2], 16), b: parseInt(m[3], 16), a: 1 };
    m = /^rgba\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d*\.?\d+)\s*\)$/i.exec(s);
    if (!m) return null;
    var c = { r: +m[1], g: +m[2], b: +m[3], a: +m[4] };
    return c.r > 255 || c.g > 255 || c.b > 255 || c.a > 1 ? null : c;
  }

  /* One input's stored value, or its default when the value is not one the input can take. */
  function cleanOne(x, v) {
    if (x.type === "bool") return v === true || v === false ? v : x.defval;
    if (x.type === "color") {
      var c = parseColor(v);
      return c ? rgba(c.r, c.g, c.b, c.a) : x.defval;
    }
    if (x.type === "text") {
      if (typeof v !== "string") return x.defval;
      if (x.options) return x.options.indexOf(v) >= 0 ? v : x.defval;
      return v.slice(0, TEXT_MAX);
    }
    // integer, float: a finite number (numeric strings count), whole for integers, within min/max and the options
    if (v == null || v === "" || typeof v === "boolean") return x.defval;
    var n = Number(v);
    if (!isFinite(n)) return x.defval;
    if (x.type === "integer") n = Math.round(n);
    if (x.min != null) n = Math.max(x.min, n);
    if (x.max != null) n = Math.min(x.max, n);
    if (x.options && x.options.indexOf(n) < 0) return x.defval;
    return n;
  }
  /* A complete values object for indicator `id` from whatever was stored: unknown keys
     are dropped, missing or unusable ones take the default. */
  function clean(id, raw) {
    var src = raw && typeof raw === "object" ? raw : {}, out = {};
    byId(id).inputs.forEach(function (x) { out[x.id] = cleanOne(x, src[x.id]); });
    return out;
  }
  /* All five indicators' stored settings: each on only when stored as `true`, and hidden (on the
     chart but not drawn) only when stored as `true`. */
  function prefs(raw) {
    var src = raw && typeof raw === "object" ? raw : {}, out = {};
    LIST.forEach(function (ind) {
      var p = src[ind.id] && typeof src[ind.id] === "object" ? src[ind.id] : {};
      out[ind.id] = { on: p.on === true, hidden: p.hidden === true, v: clean(ind.id, p.v) };
    });
    return out;
  }
  function preset(id) {
    var out = defaults(id), over = PRESET[id] || {};
    Object.keys(over).forEach(function (k) { out[k] = over[k]; });
    return out;
  }

  var api = { LIST: LIST, PRESET: PRESET, byId: byId, defaults: defaults, clean: clean, prefs: prefs, preset: preset,
    parseColor: parseColor, rgba: rgba };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ReplayTvSchema = api;
})(this);
