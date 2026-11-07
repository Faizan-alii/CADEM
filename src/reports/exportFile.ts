import { Directory, File, Paths } from "expo-file-system";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";

import type { Report } from "./build";
import { toCsv } from "./csv";
import { reportFileName, type ExportFormat } from "./fileName";
import { reportToHtml } from "./html";

// Saves a report as a file in the app's PRIVATE cache folder and hands it to Android's share sheet. Nothing is written to
// public storage and nothing is uploaded. Needs no internet. Files from earlier exports are deleted first, so the folder
// holds at most the file just made.

export type { ExportFormat };
export type ExportResult = { ok: true; fileName: string } | { ok: false; message: string };

const FOLDER = "cadem-reports";
function exportFolder(): Directory {
  const folder = new Directory(Paths.cache, FOLDER);
  if (!folder.exists) folder.create({ intermediates: true, idempotent: true });
  return folder;
}

function clearOldExports(folder: Directory): void {
  for (const entry of folder.list()) {
    try {
      entry.delete();
    } catch {
      // A file that is in use stays; it is removed on the next export.
    }
  }
}

// The failing step and the system message (never record data) so the screen can say what went wrong.
function reason(step: string, error: unknown): string {
  const text = error instanceof Error ? error.message : "unknown error";
  return `${step}: ${text.slice(0, 160)}`;
}

export async function exportReport(report: Report, format: ExportFormat): Promise<ExportResult> {
  let step = "sharing check";
  try {
    if (!(await Sharing.isAvailableAsync())) return { ok: false, message: "This phone cannot share files from CADEM." };
    step = "preparing folder";
    const folder = exportFolder();
    clearOldExports(folder);
    const fileName = reportFileName(report, format);
    let file: File;
    if (format === "csv") {
      file = new File(folder, fileName);
      file.create({ overwrite: true });
      file.write(toCsv(report.columns, report.rows));
    } else {
      step = "creating PDF";
      const printed = await Print.printToFileAsync({ html: reportToHtml(report) });
      step = "saving PDF";
      // expo-print already wrote the PDF into the app's private cache. Moving it to our named folder is only tidier;
      // on some phones Expo Go is refused read access to it, so then the file is shared where it is.
      try {
        file = new File(folder, fileName);
        await new File(printed.uri).move(file);
      } catch {
        file = new File(printed.uri);
      }
    }
    step = "opening share sheet";
    await Sharing.shareAsync(file.uri, {
      mimeType: format === "csv" ? "text/csv" : "application/pdf",
      dialogTitle: `Share ${report.title}`,
      UTI: format === "csv" ? "public.comma-separated-values-text" : "com.adobe.pdf",
    });
    return { ok: true, fileName };
  } catch (error) {
    // Expo Go limits which folders a project may read, and expo-print writes outside them, so sharing the PDF file can be
    // refused there. Android's own print dialog ("Save as PDF") needs no file access, so offer that instead.
    if (format === "pdf" && step !== "creating PDF") {
      try {
        await Print.printAsync({ html: reportToHtml(report) });
        return { ok: true, fileName: "PDF (use Save as PDF in the print screen)" };
      } catch {
        // fall through to the error below
      }
    }
    const what = format === "pdf" ? "The PDF could not be created or shared." : "The CSV file could not be created or shared.";
    return { ok: false, message: `${what} (${reason(step, error)})` };
  }
}
