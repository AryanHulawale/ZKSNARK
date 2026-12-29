// Tables as CSV files, the way spreadsheets write and read them.

import { test } from "node:test";
import assert from "node:assert/strict";
import { csvText, readCsv, readTable } from "../packages/core/src/csv.ts";

test("a table comes back from its file as it was", () => {
  const rows = [
    ["Name", "Note"],
    ["Asha", 'said "yes", twice'],
    ["Line\nbreak", ""],
    ["=cmd()", "-5"],
    ["  spaces  ", "ünïcödé"],
  ];
  assert.deepEqual(readCsv(csvText(rows)), rows);
});

test("no cell in a file can run as a formula in a spreadsheet", () => {
  assert.equal(csvText([["=1+1", "+44", "@a", "-1", "\tx", "plain"]]), "'=1+1,'+44,'@a,'-1,'\tx,plain\r\n");
  assert.equal(csvText([[-73.985, 12]]), "-73.985,12\r\n", "a number is only a number");
});

test("files from other programs are read too: semicolons, tabs, a byte order mark, either line end", () => {
  const rows = [["name", "lat"], ["A, B", "1,5"]];
  assert.deepEqual(readCsv("\ufeffname;lat\r\nA, B;1,5\r\n"), rows);
  assert.deepEqual(readCsv("name\tlat\nA, B\t1,5"), rows);
  assert.deepEqual(readCsv('name,lat\r"A, B","1,5"\r'), rows);
  assert.deepEqual(readCsv("a,b\n\n , \nc,d\n"), [["a", "b"], ["c", "d"]], "empty lines are left out");
  assert.deepEqual(readCsv(""), []);
});

test("columns are found by any of their usual names, wherever they are", () => {
  const COLUMNS = { name: ["name", "place"], lat: ["lat", "latitude"], radius: ["radius", "radius m"] } as const;
  const { rows, missing } = readTable("Radius (m), PLACE ,Latitude,Other\n120, Depot ,18.5,x\n,Yard,18.6", COLUMNS);
  assert.deepEqual(missing, []);
  assert.deepEqual(rows, [
    { line: 2, name: "Depot", lat: "18.5", radius: "120" },
    { line: 3, name: "Yard", lat: "18.6", radius: "" },
  ]);
  assert.deepEqual(readTable("name,size\nA,1", COLUMNS).missing, ["lat", "radius"]);
  assert.deepEqual(readTable("", COLUMNS), { rows: [], missing: ["name", "lat", "radius"] });
});
