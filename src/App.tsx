/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import FormAnalyzer from './components/FormAnalyzer';

export default function App() {
  return (
    <div className="min-h-screen bg-slate-50/50">
      <main className="py-12">
        <FormAnalyzer />
      </main>
      <footer className="py-8 text-center text-slate-400 text-sm border-t bg-white">
        <p>© 2026 Smart Form Analyzer. Powered by Tesseract.js & Gemini AI.</p>
      </footer>
    </div>
  );
}

