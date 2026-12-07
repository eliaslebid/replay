/* ==========================================================================
   SMC Replay — the icon set: path data on a 20-unit grid, drawn with a 1.5
   stroke and round joins (see .ic in ui.css). No glyph fonts, no emoji.
   ========================================================================== */
(function (root) {
  "use strict";
  var PATHS = {
    search: "M9 15A6 6 0 109 3a6 6 0 000 12zM13.5 13.5L17 17",
    chev: "M5.5 8l4.5 4.5L14.5 8",
    left: "M12 5.5L7.5 10l4.5 4.5",
    right: "M8 5.5l4.5 4.5L8 14.5",
    check: "M4.5 10.5L8 14l7.5-8",
    x: "M5 5l10 10M15 5L5 15",
    plus: "M10 4v12M4 10h12",
    candles: "M6 3v3M6 13v4M4.5 6h3v7h-3zM14 2v4M14 12v5M12.5 6h3v6h-3z",
    hollow: "M10 3v3M10 14v3M7.5 6h5v8h-5z",
    bars: "M6 4v12M6 7H4M6 13h2M14 4v12M14 6h-2M14 11h2",
    line: "M3 14l4-5 3 2 3-5 4 3",
    area: "M3 14l4-5 3 2 3-5 4 3v8H3z",
    fx: "M3 15l4-6 3 3 4-7 3 4",
    star: "M10 3l2.1 4.5 4.9.6-3.6 3.4.9 4.9L10 14l-4.3 2.4.9-4.9L3 8.1l4.9-.6z",
    undo: "M7 5L3.5 8.5 7 12M4 8.5h8a4.5 4.5 0 010 9H9",
    redo: "M13 5l3.5 3.5L13 12M16 8.5H8a4.5 4.5 0 000 9h3",
    camera: "M3 7.5A1.5 1.5 0 014.5 6h2L8 4h4l1.5 2h2A1.5 1.5 0 0117 7.5v7a1.5 1.5 0 01-1.5 1.5h-11A1.5 1.5 0 013 14.5zM10 13.5a2.75 2.75 0 100-5.5 2.75 2.75 0 000 5.5z",
    sliders: "M4 6h7M15 6h1M4 14h1M9 14h7M13 4v4M7 12v4",
    keys: "M2.5 6.5A1.5 1.5 0 014 5h12a1.5 1.5 0 011.5 1.5v7A1.5 1.5 0 0116 15H4a1.5 1.5 0 01-1.5-1.5zM5.5 8.5h.01M8.5 8.5h.01M11.5 8.5h.01M14.5 8.5h.01M6.5 12h7",
    sun: "M10 13.5a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM10 2v1.5M10 16.5V18M2 10h1.5M16.5 10H18M4.3 4.3l1.1 1.1M14.6 14.6l1.1 1.1M4.3 15.7l1.1-1.1M14.6 5.4l1.1-1.1",
    moon: "M16.5 11.5A7 7 0 018.5 3.5a7 7 0 108 8z",
    folder: "M3 6.5A1.5 1.5 0 014.5 5H8l1.5 2h6A1.5 1.5 0 0117 8.5v6a1.5 1.5 0 01-1.5 1.5h-11A1.5 1.5 0 013 14.5z",
    cross: "M10 3v5M10 12v5M3 10h5M12 10h5",
    magnet: "M5 3.5v6a5 5 0 0010 0v-6h-3.5v6a1.5 1.5 0 01-3 0v-6zM5 6.5h3.5M11.5 6.5H15",
    pencil: "M4 16l1-4 8.5-8.5 3 3L8 15z",
    eye: "M2 10s3-5.5 8-5.5S18 10 18 10s-3 5.5-8 5.5S2 10 2 10zM10 12.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z",
    eyeoff: "M3 3l14 14M8.2 5a8.6 8.6 0 011.8-.2c5 0 8 5.2 8 5.2a13 13 0 01-2.4 3M12.6 14.9A8 8 0 0110 15.5C5 15.5 2 10 2 10a13 13 0 013.2-3.6M8.2 8.3a2.5 2.5 0 003.5 3.5",
    trash: "M4 6h12M8 6V4h4v2M5.5 6l.8 10.5h7.4L14.5 6M8.5 9v5M11.5 9v5",
    lock: "M5.5 9h9v7.5h-9zM7.5 9V6.5a2.5 2.5 0 015 0V9",
    unlock: "M5.5 9h9v7.5h-9zM7.5 9V6.5a2.5 2.5 0 014.6-1.3",
    grip: "M8 5h.01M8 10h.01M8 15h.01M12 5h.01M12 10h.01M12 15h.01",
    more: "M5 10h.01M10 10h.01M15 10h.01",
    stepb: "M15 4.5v11l-8-5.5zM4.5 4.5H6v11H4.5z",
    stepf: "M5 4.5v11l8-5.5zM14 4.5h1.5v11H14z",
    play: "M6.5 4v12l10-6z",
    pause: "M5.5 4.5h3v11h-3zM11.5 4.5h3v11h-3z",
    skip: "M4 5l5.5 5L4 15M10.5 5l5.5 5-5.5 5",
    cal: "M3.5 5.5h13v11h-13zM3.5 9h13M7 3.5v3M13 3.5v3",
    dice: "M4 4h12v12H4zM7.5 7.5h.01M12.5 12.5h.01M10 10h.01M12.5 7.5h.01M7.5 12.5h.01",
    download: "M10 3.5v9M6.5 9.5L10 13l3.5-3.5M4 16.5h12",
    upload: "M10 13V4M6.5 7.5L10 4l3.5 3.5M4 16.5h12",
    link: "M8.5 11.5a3 3 0 004.2 0l2.6-2.6a3 3 0 00-4.2-4.2l-.8.8M11.5 8.5a3 3 0 00-4.2 0l-2.6 2.6a3 3 0 004.2 4.2l.8-.8",
    stats: "M4 16V9M8.5 16V4M13 16v-5M17.5 16V7",
    ticket: "M4 3.5h12v13l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5-2 1.5zM7 7.5h6M7 10.5h6",
    layers: "M10 3.5l7 3.5-7 3.5L3 7zM3 10.5l7 3.5 7-3.5M3 14l7 3.5 7-3.5",
    book: "M5 3.5h10.5v13H5a1.5 1.5 0 010-3h10.5M5 3.5A1.5 1.5 0 003.5 5v10",
    wallet: "M3.5 6.5h13v9h-13zM3.5 6.5l9-3v3M13.5 11h.01",
    l1: "M3.5 4.5h13v11h-13z",
    l2: "M3.5 4.5h13v11h-13zM10 4.5v11",
    l4: "M3.5 4.5h13v11h-13zM10 4.5v11M3.5 10h13",
    goto: "M4 10h9M9.5 6l4 4-4 4M16.5 4.5v11",
    half: "M4.5 4.5h11v11h-11zM10 4.5v11",
    warn: "M10 3.5l7.5 13h-15zM10 8.5v3.5M10 14.5h.01",
    settings: "M15.1 8.3L17.1 8.6L17.1 11.4L15.1 11.7L14.8 12.4L16 14L14 16L12.4 14.8L11.7 15.1L11.4 17.1L8.6 17.1L8.3 15.1L7.6 14.8L6 16L4 14L5.2 12.4L4.9 11.7L2.9 11.4L2.9 8.6L4.9 8.3L5.2 7.6L4 6L6 4L7.6 5.2L8.3 4.9L8.6 2.9L11.4 2.9L11.7 4.9L12.4 5.2L14 4L16 6L14.8 7.6zM12.5 10a2.5 2.5 0 11-5 0 2.5 2.5 0 015 0z"
  };
  var has = Object.prototype.hasOwnProperty;
  function svg(name) {
    return has.call(PATHS, name) ? '<svg class="ic" viewBox="0 0 20 20" aria-hidden="true"><path d="' + PATHS[name] + '"/></svg>' : "";
  }
  function fill(scope) {
    var n = scope.querySelectorAll("[data-icon]:not(option)"), i;   // an <option>'s data-icon is for the dropdown list (ui.js), not for filling
    for (i = 0; i < n.length; i++) n[i].innerHTML = svg(n[i].getAttribute("data-icon"));
  }
  var api = { PATHS: PATHS, svg: svg, fill: fill };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.Icons = api;
})(this);
