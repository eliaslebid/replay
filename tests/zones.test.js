const test = require("node:test");
const assert = require("node:assert/strict");
const Z = require("../assets/js/zones.js");
const u = (s) => Date.parse(s) / 1000;
const ZONES = ["Asia/Tokyo", "Europe/Berlin", "Europe/London", "America/New_York"];

test("parts gives the wall clock of the zone, with the weekday", () => {
  assert.deepEqual(Z.parts(u("2026-12-04T13:30Z"), "America/New_York"),
    { y: 2026, mo: 12, d: 4, h: 8, mi: 30, dow: 5 });
});

test("utc follows London's clock change of 25 October", () => {
  assert.equal(Z.utc(2026, 10, 23, 8, 0, "Europe/London"), u("2026-10-23T07:00Z"));
  assert.equal(Z.utc(2026, 10, 26, 8, 0, "Europe/London"), u("2026-10-26T08:00Z"));
});

test("utc follows New York's clock change of 1 November", () => {
  assert.equal(Z.utc(2026, 10, 30, 8, 0, "America/New_York"), u("2026-10-30T12:00Z"));
  assert.equal(Z.utc(2026, 11, 2, 8, 0, "America/New_York"), u("2026-11-02T13:00Z"));
});

test("Tokyo keeps one offset all year", () => {
  assert.equal(Z.utc(2026, 7, 1, 8, 0, "Asia/Tokyo"), u("2026-06-30T23:00Z"));
  assert.equal(Z.utc(2026, 12, 1, 8, 0, "Asia/Tokyo"), u("2026-11-30T23:00Z"));
});

test("utc follows Berlin's clock change of 25 October", () => {
  assert.equal(Z.utc(2026, 10, 23, 8, 0, "Europe/Berlin"), u("2026-10-23T06:00Z"));
  assert.equal(Z.utc(2026, 10, 26, 8, 0, "Europe/Berlin"), u("2026-10-26T07:00Z"));
});

test("utc lets the day overflow into the next month", () => {
  assert.equal(Z.utc(2026, 11, 30 + 1, 0, 0, "America/New_York"), u("2026-12-01T05:00Z"));
});

test("every wall hour of 2026 round-trips, except the hour a spring change skips", () => {
  for (const zone of ZONES) {
    let skipped = 0;
    for (let k = 0; k < 365; k++) {
      const date = new Date(Date.UTC(2026, 0, 1 + k));
      const y = date.getUTCFullYear(), mo = date.getUTCMonth() + 1, d = date.getUTCDate();
      for (let h = 0; h < 24; h++) {
        const p = Z.parts(Z.utc(y, mo, d, h, 15, zone), zone);
        if (p.h !== h) { skipped++; continue; }
        assert.deepEqual([p.y, p.mo, p.d, p.h, p.mi], [y, mo, d, h, 15], `${zone} ${y}-${mo}-${d} ${h}:15`);
      }
    }
    assert.equal(skipped, zone === "Asia/Tokyo" ? 0 : 1, zone);
  }
});

test("every UTC hour of 2026 round-trips; a repeated wall hour maps to its first instance", () => {
  for (const zone of ZONES) {
    let repeated = 0;
    for (let t = u("2026-01-01T00:00Z"); t < u("2027-01-01T00:00Z"); t += 3600) {
      const p = Z.parts(t + 900, zone);
      const back = Z.utc(p.y, p.mo, p.d, p.h, p.mi, zone);
      if (back === t + 900) continue;
      repeated++;
      assert.equal(back, t + 900 - 3600, `${zone} ${new Date(t * 1000).toISOString()}`);
    }
    assert.equal(repeated, zone === "Asia/Tokyo" ? 0 : 1, zone);
  }
});

test("offset is seconds east of UTC", () => {
  assert.equal(Z.offset(u("2026-07-01T00:00Z"), "Europe/Berlin"), 7200);
  assert.equal(Z.offset(u("2026-12-04T13:30Z"), "America/New_York"), -18000);
  assert.equal(Z.offset(u("2026-12-04T13:30Z"), "Asia/Tokyo"), 32400);
});

test("day and ymd round-trip", () => {
  assert.deepEqual(Z.ymd(Z.day(u("2026-12-04T13:30Z"), "America/New_York")), { y: 2026, mo: 12, d: 4 });
  assert.equal(Z.day(u("1970-01-01T12:00Z"), "Europe/London"), 0);
});

test("day changes at the zone's midnight, not UTC's", () => {
  // 03:59Z and 04:01Z on 5 December are 22:59 and 23:01 in New York (same day)
  assert.equal(Z.day(u("2026-12-05T03:59Z"), "America/New_York"), Z.day(u("2026-12-05T04:01Z"), "America/New_York"));
  // 04:59Z and 05:00Z straddle New York's midnight
  assert.equal(Z.day(u("2026-12-05T05:00Z"), "America/New_York") - Z.day(u("2026-12-05T04:59Z"), "America/New_York"), 1);
  // 14:59Z and 15:00Z straddle Tokyo's midnight
  assert.equal(Z.day(u("2026-12-04T15:00Z"), "Asia/Tokyo") - Z.day(u("2026-12-04T14:59Z"), "Asia/Tokyo"), 1);
});
