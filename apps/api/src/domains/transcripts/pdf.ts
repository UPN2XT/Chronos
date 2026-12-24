import PDFDocument from "pdfkit";
import { fileURLToPath } from "node:url";
import type { Transcript } from "./contract.js";

const transcriptFont = fileURLToPath(
  new URL("../../../assets/fonts/DejaVuSans.ttf", import.meta.url),
);

const colors = {
  ink: "#17212b",
  muted: "#586575",
  rule: "#d5dbe1",
  pale: "#f3f6f8",
  navy: "#23394d",
  white: "#ffffff",
};

type TextOptions = {
  width: number;
  size: number;
  color?: string;
  lineGap?: number;
};

/** Builds an embedded-font PDF while preserving the transcript's recorded text. */
export function generateTranscriptPdf(transcript: Transcript): Promise<Buffer> {
  const doc = new PDFDocument({
    size: "A4",
    pdfVersion: "1.4",
    margins: { top: 68, right: 48, bottom: 62, left: 48 },
    bufferPages: true,
    info: {
      Title: `Academic transcript - ${transcript.academicYear}`,
      Author: "Chronos Academic System",
      Subject: "Recorded academic results",
    },
  });
  const chunks: Buffer[] = [];
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));

  const pageWidth = doc.page.width;
  const pageHeight = doc.page.height;
  const left = 48;
  const right = pageWidth - 48;
  const contentWidth = right - left;
  const contentBottom = pageHeight - 96;
  const contentTop = 68;
  let y = contentTop;

  doc.registerFont("Chronos", transcriptFont);
  doc.font("Chronos");

  function drawRunningHeader() {
    doc.save();
    doc.font("Chronos").fontSize(8).fillColor(colors.muted);
    doc.text("GERMAN UNIVERSITY IN CAIRO  |  ACADEMIC TRANSCRIPT", left, 25, {
      width: contentWidth,
      lineBreak: false,
    });
    doc.moveTo(left, 43).lineTo(right, 43).lineWidth(0.8).strokeColor(colors.rule).stroke();
    doc.restore();
  }

  doc.on("pageAdded", drawRunningHeader);
  drawRunningHeader();

  function measure(text: string, options: TextOptions): number {
    doc.font("Chronos").fontSize(options.size);
    return doc.heightOfString(text || " ", {
      width: options.width,
      lineGap: options.lineGap ?? 2,
    });
  }

  function ensureSpace(height: number) {
    if (y + height <= contentBottom) return;
    doc.addPage();
    y = contentTop;
  }

  function drawText(text: string, x: number, top: number, options: TextOptions) {
    doc
      .font("Chronos")
      .fontSize(options.size)
      .fillColor(options.color ?? colors.ink);
    const height = measure(text, options);
    doc.text(text, x, top, {
      width: options.width,
      lineGap: options.lineGap ?? 2,
      paragraphGap: 0,
    });
    return height;
  }

  // The first page carries the full report title and student details. Names and
  // identifiers use measured, wrapping text rather than fixed single-line slots.
  doc.font("Chronos").fontSize(16).fillColor(colors.ink);
  doc.text("GERMAN UNIVERSITY IN CAIRO", left, y, { width: contentWidth });
  y += measure("GERMAN UNIVERSITY IN CAIRO", { width: contentWidth, size: 16 }) + 2;
  drawText("Official Academic Transcript", left, y, {
    width: contentWidth,
    size: 11,
    color: colors.muted,
  });
  y += 23;
  doc.moveTo(left, y).lineTo(right, y).lineWidth(1).strokeColor(colors.rule).stroke();
  y += 14;

  const nameLabelHeight = measure("STUDENT NAME", {
    width: contentWidth - 24,
    size: 7.5,
  });
  const nameHeight = measure(transcript.student.fullName, {
    width: contentWidth - 24,
    size: 11,
    lineGap: 2,
  });
  const idYearTop = y + 10 + nameLabelHeight + 3 + nameHeight + 9;
  const infoGap = 18;
  const infoColumnWidth = (contentWidth - 24 - infoGap) / 2;
  const idLabelHeight = measure("STUDENT ID", {
    width: infoColumnWidth,
    size: 7.5,
  });
  const yearX = left + 12 + infoColumnWidth + infoGap;
  const yearLabelHeight = measure("ACADEMIC YEAR", {
    width: infoColumnWidth,
    size: 7.5,
  });
  const valueTop = idYearTop + Math.max(idLabelHeight, yearLabelHeight) + 3;
  const idHeight = measure(transcript.student.studentId ?? "Not recorded", {
    width: infoColumnWidth,
    size: 9.5,
  });
  const yearHeight = measure(transcript.academicYear, { width: infoColumnWidth, size: 9.5 });
  const studentInfoHeight = valueTop - y + Math.max(idHeight, yearHeight) + 12;
  ensureSpace(studentInfoHeight + 8);
  const cardTop = y;
  doc
    .roundedRect(left, cardTop, contentWidth, studentInfoHeight, 5)
    .fillAndStroke(colors.pale, colors.rule);
  const cardNameTop = cardTop + 10 + nameLabelHeight + 3;
  drawText("STUDENT NAME", left + 12, cardTop + 10, {
    width: contentWidth - 24,
    size: 7.5,
    color: colors.muted,
  });
  drawText(transcript.student.fullName, left + 12, cardNameTop, {
    width: contentWidth - 24,
    size: 11,
  });
  const cardIdTop = cardNameTop + nameHeight + 9;
  drawText("STUDENT ID", left + 12, cardIdTop, {
    width: infoColumnWidth,
    size: 7.5,
    color: colors.muted,
  });
  drawText("ACADEMIC YEAR", yearX, cardIdTop, {
    width: infoColumnWidth,
    size: 7.5,
    color: colors.muted,
  });
  const cardValuesTop = cardIdTop + idLabelHeight + 3;
  drawText(transcript.student.studentId ?? "Not recorded", left + 12, cardValuesTop, {
    width: infoColumnWidth,
    size: 9.5,
  });
  drawText(transcript.academicYear, yearX, cardValuesTop, {
    width: infoColumnWidth,
    size: 9.5,
  });
  y += studentInfoHeight + 16;

  const seasons = ["winter", "spring", "summer"] as const;
  if (transcript.courses.length === 0) {
    const emptyMessage = `No academic results have been recorded for ${transcript.academicYear}.`;
    const messageHeight = measure(emptyMessage, { width: contentWidth - 28, size: 10 });
    ensureSpace(messageHeight + 28);
    doc
      .roundedRect(left, y, contentWidth, messageHeight + 22, 4)
      .fillAndStroke(colors.pale, colors.rule);
    drawText(emptyMessage, left + 14, y + 11, {
      width: contentWidth - 28,
      size: 10,
      color: colors.muted,
    });
    y += messageHeight + 34;
  } else {
    for (const season of seasons) {
      const seasonCourses = transcript.courses.filter((course) => course.term.season === season);
      if (seasonCourses.length === 0) continue;

      const termName = seasonCourses[0]?.term.name ?? "";
      const seasonTitle = `${season.toUpperCase()} TERM RESULTS${termName ? ` - ${termName}` : ""}`;
      const titleHeight = measure(seasonTitle, { width: contentWidth - 24, size: 9.5, lineGap: 1 });
      const bannerHeight = titleHeight + 14;
      ensureSpace(bannerHeight + 42);
      doc.roundedRect(left, y, contentWidth, bannerHeight, 3).fill(colors.navy);
      drawText(seasonTitle, left + 12, y + 7, {
        width: contentWidth - 24,
        size: 9.5,
        color: colors.white,
        lineGap: 1,
      });
      y += bannerHeight + 8;

      const courseX = left + 10;
      const codeWidth = 78;
      const nameX = courseX + codeWidth + 8;
      const hoursWidth = 76;
      const resultWidth = 94;
      const hoursX = right - hoursWidth - resultWidth - 4;
      const resultX = right - resultWidth;
      const nameWidth = hoursX - nameX - 10;
      const tableHeadHeight = 18;
      doc.rect(left, y, contentWidth, tableHeadHeight).fill(colors.pale);
      drawText("COURSE CODE", courseX, y + 5, { width: codeWidth, size: 6.8, color: colors.muted });
      drawText("COURSE NAME", nameX, y + 5, { width: nameWidth, size: 6.8, color: colors.muted });
      drawText("HOURS", hoursX, y + 5, { width: hoursWidth, size: 6.8, color: colors.muted });
      drawText("RESULT", resultX, y + 5, { width: resultWidth, size: 6.8, color: colors.muted });
      y += tableHeadHeight + 7;

      for (const course of seasonCourses) {
        const codeHeight = measure(course.courseCode, { width: codeWidth, size: 8.2 });
        const courseName = course.courseName || "Not recorded";
        const nameHeight = measure(courseName, { width: nameWidth, size: 8.2 });
        const hoursText = course.creditHours != null ? `${course.creditHours} hrs` : "Not recorded";
        const hoursHeight = measure(hoursText, { width: hoursWidth, size: 8.2 });
        const resultText = course.result ?? "Not recorded";
        const resultHeight = measure(resultText, { width: resultWidth, size: 8.2 });
        const makeupLines = course.makeups.map((makeup) => {
          const examDate = new Intl.DateTimeFormat("en-GB", {
            timeZone: "Africa/Cairo",
            dateStyle: "medium",
          }).format(new Date(makeup.examinationDate));
          const attempt = `${makeup.attempt.charAt(0).toUpperCase()}${makeup.attempt.slice(1)} makeup`;
          return `${attempt} - Exam ${examDate} - Result: ${makeup.result}`;
        });
        const makeupHeight = makeupLines.reduce(
          (total, line) => total + measure(line, { width: contentWidth - 36, size: 7.8 }) + 4,
          0,
        );
        const rowHeight =
          Math.max(codeHeight, nameHeight, hoursHeight, resultHeight) + makeupHeight + 13;
        ensureSpace(rowHeight + 4);
        doc.moveTo(left, y).lineTo(right, y).lineWidth(0.6).strokeColor(colors.rule).stroke();
        drawText(course.courseCode, courseX, y + 6, { width: codeWidth, size: 8.2 });
        drawText(courseName, nameX, y + 6, { width: nameWidth, size: 8.2 });
        drawText(hoursText, hoursX, y + 6, { width: hoursWidth, size: 8.2 });
        drawText(resultText, resultX, y + 6, { width: resultWidth, size: 8.2 });
        let makeupY = y + 6 + Math.max(codeHeight, nameHeight, hoursHeight, resultHeight) + 3;
        for (const line of makeupLines) {
          const lineHeight = drawText(line, left + 24, makeupY, {
            width: contentWidth - 36,
            size: 7.8,
            color: colors.muted,
          });
          makeupY += lineHeight + 4;
        }
        y += rowHeight;
      }
      y += 14;
    }
  }

  const range = doc.bufferedPageRange();
  for (let pageIndex = range.start; pageIndex < range.start + range.count; pageIndex++) {
    doc.switchToPage(pageIndex);
    const pageNumber = pageIndex - range.start + 1;
    doc.save();
    doc
      .moveTo(left, pageHeight - 88)
      .lineTo(right, pageHeight - 88)
      .lineWidth(0.7)
      .strokeColor(colors.rule)
      .stroke();
    doc.font("Chronos").fontSize(7).fillColor(colors.muted);
    doc.text(
      "Results are shown as recorded. No final course grade is calculated from makeup results.",
      left,
      pageHeight - 77,
      { width: contentWidth - 90, lineBreak: false },
    );
    doc.text(`Page ${pageNumber} of ${range.count}`, right - 86, pageHeight - 77, {
      width: 86,
      align: "right",
      lineBreak: false,
    });
    doc.restore();
  }

  const completed = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  doc.end();
  return completed;
}
