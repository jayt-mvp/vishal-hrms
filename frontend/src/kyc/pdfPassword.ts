/** The PDF needs a password (e-Aadhaar: first 4 letters of the name in capitals + year of birth). Kept apart from pdf.ts so pdf.js loads only when a PDF is read. */
export class PdfPasswordError extends Error {
  constructor(public wrong: boolean) {
    super(wrong ? 'That password is not right.' : 'This PDF is protected with a password.');
  }
}
