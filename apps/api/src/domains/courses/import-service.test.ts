import { describe, expect, it } from "vitest";
import { courseCsvHeaders, courseCsvTemplate, parseCourseCsv } from "./import-service.js";

const header = courseCsvHeaders.join(",");
const row = "IMPT A,Algorithms,3,core,MET,CS|DMET,3|4,winter|spring,";

describe("course CSV format", () => {
  it("keeps the downloadable header-only template synchronized with the parser", () => {
    const parsed = parseCourseCsv(courseCsvTemplate);
    expect(parsed.errors).toEqual([
      { row: 1, field: "file", message: "Add at least one course below the header row." },
    ]);
    expect(parseCourseCsv(courseCsvTemplate + row + "\n").errors).toEqual([]);
  });

  it("accepts BOM, CRLF, reordered headers, quoted commas and list cells", () => {
    const csv = `\uFEFFname,code,creditHours,courseType,faculty,majors,recommendedSemesters,offeringSeasons,prerequisites\r\n"Algorithms, Advanced",IMPT A,3,core,MET,CS|DMET,3|4,winter|spring,\r\n`;
    const parsed = parseCourseCsv(csv);
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows[0]).toMatchObject({
      row: 2,
      value: { name: "Algorithms, Advanced", majors: ["CS", "DMET"], recommendedSemesters: [3, 4] },
    });
  });

  it("accepts header casing and spaces, mixed-case options, and repeated code spaces", () => {
    const csv = ` Code , NAME , Credit Hours , COURSE TYPE , Faculty , Majors , Recommended Semesters , Offering Seasons , Prerequisites \n csen   901 , Advanced AI , 3 , ElEcTiVe , MET , CS | DMET , 9 | 10 , WINTER | Spring , csen   501 | MATH 501 \n`;
    const parsed = parseCourseCsv(csv);
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows[0]?.value).toMatchObject({
      code: "CSEN 901",
      courseType: "elective",
      offeringSeasons: ["winter", "spring"],
      prerequisites: ["CSEN 501", "MATH 501"],
    });
  });

  it("corrects compact course codes and prerequisites to the spaced uppercase form", () => {
    const parsed = parseCourseCsv(
      `${header}\ncsen301,Algorithms,3,core,MET,CS,3,winter,math103| CHEMp102\n`,
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows[0]?.value).toMatchObject({
      code: "CSEN 301",
      prerequisites: ["MATH 103", "CHEMP 102"],
    });
  });

  it("rejects missing, duplicate and unexpected headers", () => {
    expect(parseCourseCsv(header.replace("faculty,", "") + "\n" + row).errors).toContainEqual(
      expect.objectContaining({ field: "faculty" }),
    );
    expect(parseCourseCsv(header + ", CODE \n" + row + ",IMPT B").errors).toContainEqual(
      expect.objectContaining({
        field: "code",
        message: 'Column "code" appears more than once. Keep only one.',
      }),
    );
    expect(parseCourseCsv(header + ",extra\n" + row + ",x").errors).toContainEqual(
      expect.objectContaining({ field: "extra" }),
    );
  });

  it("reports physical row and field for invalid values and column counts", () => {
    const parsed = parseCourseCsv(
      `${header}\n${row}\nIMPT B,Bad,31,wrong,MET,CS,11,autumn,\nIMPT C,Incomplete\n`,
    );
    expect(parsed.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ row: 3, field: "creditHours" }),
        expect.objectContaining({ row: 3, field: "courseType" }),
        expect.objectContaining({ row: 3, field: "recommendedSemesters" }),
        expect.objectContaining({ row: 3, field: "offeringSeasons" }),
        expect.objectContaining({ row: 4, field: "file" }),
      ]),
    );
    expect(parsed.errors).toContainEqual(
      expect.objectContaining({
        row: 3,
        field: "courseType",
        message: "Use core, elective, or huma.",
      }),
    );
    expect(parsed.errors).toContainEqual(
      expect.objectContaining({
        row: 3,
        field: "creditHours",
        message: "Enter a number from 0 to 30, such as 3 or 3.5.",
      }),
    );
  });

  it("shows one clear message when several values in a list are invalid", () => {
    const parsed = parseCourseCsv(`${header}\nIMPT A,Algorithms,3,core,MET,CS,11|12,winter,\n`);
    expect(parsed.errors.filter((issue) => issue.field === "recommendedSemesters")).toEqual([
      {
        row: 2,
        field: "recommendedSemesters",
        message: "Use semester numbers 1 to 10, separated with |.",
      },
    ]);
  });

  it("uses the starting physical line for quoted multiline records", () => {
    const parsed = parseCourseCsv(
      `${header}\nIMPT A,"Long\nName",3,core,MET,CS,3,winter,\nIMPT B,Bad,31,core,MET,CS,3,winter,\n`,
    );
    expect(parsed.rows[0]?.row).toBe(2);
    expect(parsed.errors).toContainEqual(expect.objectContaining({ row: 4, field: "creditHours" }));
  });

  it("rejects malformed quotes, empty files and oversized files", () => {
    expect(parseCourseCsv(`${header}\n"unclosed`).errors[0]?.field).toBe("file");
    expect(parseCourseCsv("").errors[0]?.message).toContain("This CSV is empty");
    expect(parseCourseCsv("x".repeat(100_001)).errors[0]?.message).toContain("100 KB");
  });

  it("limits the batch to 500 data rows", () => {
    const rows = Array.from({ length: 501 }, (_, index) => row.replace("IMPT A", `IMPT ${index}`));
    const parsed = parseCourseCsv(`${header}\n${rows.join("\n")}\n`);
    expect(parsed.errors).toContainEqual(
      expect.objectContaining({
        field: "file",
        message: "This CSV has more than 500 courses. Split it into smaller files.",
      }),
    );
  });
});
