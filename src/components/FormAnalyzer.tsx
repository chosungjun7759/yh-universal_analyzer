import React, { useState, useRef } from 'react';
import { createWorker } from 'tesseract.js';
import * as pdfjsLib from 'pdfjs-dist';
import * as XLSX from 'xlsx';
import { structureOCRText, StructuredFormData } from '@/src/services/gemini';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Separator } from '@/components/ui/separator';
import { FileText, Upload, Loader2, CheckCircle2, AlertCircle, BrainCircuit, Image as ImageIcon, Copy, Check, FileSpreadsheet, FileDown, MousePointer2, Settings2, Eye, EyeOff, X, ChevronLeft, ChevronRight, Trash2, Plus, Info } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

// Set up PDF.js worker
pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/2.16.105/pdf.worker.min.js';

interface Region {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
}

const COLORS = ['#ef4444','#3b82f6','#22c55e','#f59e0b','#8b5cf6',
                '#ec4899','#06b6d4','#84cc16','#f97316','#6366f1'];

export default function FormAnalyzer() {
  const [file, setFile] = useState<File | null>(null);
  const [results, setResults] = useState<StructuredFormData[]>([]);
  const [rawTexts, setRawTexts] = useState<string[]>([]);
  const [status, setStatus] = useState<'idle' | 'processing' | 'done' | 'error'>('idle');
  const [progress, setProgress] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [useAI, setUseAI] = useState(false);
  const [currentStep, setCurrentStep] = useState(1);

  // Universal Analyzer States
  const [regions, setRegions] = useState<Region[]>([]);
  const [isDrawing, setIsDrawing] = useState(false);
  const [startPos, setStartPos] = useState({ x: 0, y: 0 });
  const [dragRect, setDragRect] = useState<{x: number, y: number, w: number, h: number} | null>(null);
  const [regionName, setRegionName] = useState('');
  const [threshold, setThreshold] = useState(12);
  const [renderScale, setRenderScale] = useState(3.0);
  const [doOCR, setDoOCR] = useState(true);

  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const uploadedFile = e.target.files?.[0];
    if (uploadedFile && uploadedFile.type === 'application/pdf') {
      setFile(uploadedFile);
      setResults([]);
      setRawTexts([]);
      setStatus('idle');
      setProgress(0);
      setError(null);
      setRegions([]);
      
      const arrayBuffer = await uploadedFile.arrayBuffer();
      const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
      pdfDocRef.current = pdf;
      setTotalPages(pdf.numPages);
      setCurrentPage(1);
      await renderPage(1, pdf);
      setCurrentStep(2);
    }
  };

  const renderPage = async (pageNumber: number, pdfDoc: pdfjsLib.PDFDocumentProxy) => {
    const page = await pdfDoc.getPage(pageNumber);
    const viewport = page.getViewport({ scale: renderScale });
    
    if (previewCanvasRef.current && overlayCanvasRef.current) {
      const pCanvas = previewCanvasRef.current;
      const oCanvas = overlayCanvasRef.current;
      const pCtx = pCanvas.getContext('2d')!;
      
      pCanvas.width = oCanvas.width = viewport.width;
      pCanvas.height = oCanvas.height = viewport.height;
      
      await page.render({ canvasContext: pCtx, viewport }).promise;
      redrawOverlay();
    }
  };

  const changePage = async (dir: number) => {
    const next = currentPage + dir;
    if (next < 1 || next > totalPages || !pdfDocRef.current) return;
    setCurrentPage(next);
    await renderPage(next, pdfDocRef.current);
  };

  const redrawOverlay = (draft?: {x: number, y: number, w: number, h: number}) => {
    if (!overlayCanvasRef.current) return;
    const ctx = overlayCanvasRef.current.getContext('2d')!;
    ctx.clearRect(0, 0, overlayCanvasRef.current.width, overlayCanvasRef.current.height);

    regions.forEach(r => {
      ctx.strokeStyle = r.color;
      ctx.lineWidth = 3;
      ctx.strokeRect(r.x, r.y, r.w, r.h);
      ctx.fillStyle = r.color + '33';
      ctx.fillRect(r.x, r.y, r.w, r.h);
      
      ctx.fillStyle = r.color;
      ctx.font = 'bold 14px sans-serif';
      ctx.fillText(r.name, r.x + 5, r.y - 5);
    });

    if (draft) {
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 3]);
      ctx.strokeRect(draft.x, draft.y, draft.w, draft.h);
      ctx.fillStyle = 'rgba(37, 99, 235, 0.1)';
      ctx.fillRect(draft.x, draft.y, draft.w, draft.h);
      ctx.setLineDash([]);
    }
  };

  const getMousePos = (e: React.MouseEvent) => {
    if (!overlayCanvasRef.current) return { x: 0, y: 0 };
    const rect = overlayCanvasRef.current.getBoundingClientRect();
    const scaleX = overlayCanvasRef.current.width / rect.width;
    const scaleY = overlayCanvasRef.current.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY
    };
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    setIsDrawing(true);
    const pos = getMousePos(e);
    setStartPos(pos);
    setDragRect(null);
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDrawing) return;
    const pos = getMousePos(e);
    const rect = {
      x: Math.min(startPos.x, pos.x),
      y: Math.min(startPos.y, pos.y),
      w: Math.abs(pos.x - startPos.x),
      h: Math.abs(pos.y - startPos.y)
    };
    setDragRect(rect);
    redrawOverlay(rect);
  };

  const handleMouseUp = () => {
    if (!isDrawing) return;
    setIsDrawing(false);
    
    if (dragRect && dragRect.w > 10 && dragRect.h > 10) {
      let name = regionName.trim();
      if (!name) {
        name = prompt('이 영역의 이름을 입력하세요 (예: 라인댄스, 요가):') || '';
      }
      
      if (name) {
        const color = COLORS[regions.length % COLORS.length];
        setRegions([...regions, { ...dragRect, name, color }]);
        setRegionName('');
      }
    }
    setDragRect(null);
    redrawOverlay();
  };

  const adaptiveBinarize = (ctx: CanvasRenderingContext2D, w: number, h: number) => {
    const src = ctx.getImageData(0, 0, w, h);
    const d = src.data;
    const out = new Uint8ClampedArray(d.length);
    const B = 40;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const gray = 0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2];
        let sum = 0, cnt = 0;
        for (let sy = Math.max(0, y - B); sy <= Math.min(h - 1, y + B); sy += 4)
          for (let sx = Math.max(0, x - B); sx <= Math.min(w - 1, x + B); sx += 4) {
            const si = (sy * w + sx) * 4;
            sum += 0.299 * d[si] + 0.587 * d[si + 1] + 0.114 * d[si + 2];
            cnt++;
          }
        const val = gray < (sum / cnt) - 8 ? 0 : 255;
        out[idx] = out[idx + 1] = out[idx + 2] = val; out[idx + 3] = 255;
      }
    }
    const oc = document.createElement('canvas');
    oc.width = w; oc.height = h;
    oc.getContext('2d')!.putImageData(new ImageData(out, w, h), 0, 0);
    return oc;
  };

  const checkMark = (ctx: CanvasRenderingContext2D, r: Region, thresh: number) => {
    try {
      const d = ctx.getImageData(Math.round(r.x), Math.round(r.y), Math.round(r.w), Math.round(r.h)).data;
      let dark = 0;
      for (let i = 0; i < d.length; i += 4)
        if (d[i] < 90 && d[i + 1] < 90 && d[i + 2] < 90) dark++;
      return (dark / (r.w * r.h)) * 100 > thresh;
    } catch { return false; }
  };

  const extractFormData = (rawText: string) => {
    const text = rawText.replace(/[ㄱ-ㅎㅏ-ㅣ]/g, '').replace(/[|\\<>{}[\]]/g, ' ').replace(/\r/g, '\n');

    let name = '';
    const namePats = [
      /(?:성\s*명|이\s*름)\s*[:\s]*([가-힣]{2,5})/,
      /신\s*청\s*인\s*[:\s]*([가-힣]{2,5})/,
    ];
    for (const p of namePats) {
      const m = text.match(p);
      if (m) { name = m[1].trim(); break; }
    }
    if (!name) {
      const SKIP = ['연희', '복지관', '신청', '프로그램', '나들이', '사회교육', '주의사항', '개인정보', '서대문', '구립'];
      const cands = [...text.matchAll(/[가-힣]{2,4}/g)].map(m => m[0]).filter(w => !SKIP.some(s => w.includes(s)));
      name = cands[0] || '직접입력';
    }

    let phone = '';
    const pm = text.match(/0[1]0[\s\-\.]?[0-9]{3,4}[\s\-\.]?[0-9]{4}/);
    if (pm) {
      const d = pm[0].replace(/\D/g, '');
      phone = d.length === 11 ? `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}` : pm[0];
    }

    let birth = '';
    const jm = text.match(/([0-9]{6})\s*[-–]\s*([0-9]{7})/);
    if (jm) {
      const yy = jm[1].slice(0, 2), mm = jm[1].slice(2, 4), dd = jm[1].slice(4, 6);
      const gen = jm[2][0];
      const yyyy = (gen === '1' || gen === '2') ? `19${yy}` : `20${yy}`;
      birth = `${yyyy}-${mm}-${dd}`;
    }

    return { name: name || '직접입력', phone: phone || '직접확인', birth: birth || '직접확인' };
  };

  const runAnalysis = async () => {
    if (!pdfDocRef.current) return;
    
    try {
      setStatus('processing');
      setProgress(0);
      setError(null);
      setCurrentStep(3);
      const allResults: StructuredFormData[] = [];
      const allRawTexts: string[] = [];

      const worker = await createWorker('kor+eng');
      await worker.setParameters({
        tessedit_pageseg_mode: '6' as any,
        tessedit_ocr_engine_mode: '1' as any,
        preserve_interword_spaces: '1',
      });

      const pdf = pdfDocRef.current;
      for (let i = 1; i <= pdf.numPages; i++) {
        setCurrentPage(i);
        const page = await pdf.getPage(i);
        const viewport = page.getViewport({ scale: renderScale });
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d')!;
        canvas.height = viewport.height;
        canvas.width = viewport.width;
        await page.render({ canvasContext: context, viewport }).promise;

        const checkResults: Record<string, boolean> = {};
        regions.forEach(r => {
          checkResults[r.name] = checkMark(context, r, threshold);
        });

        let ocrData = { name: '', phone: '', birth: '', confidence: 0 };
        let text = "";
        if (doOCR) {
          const processed = adaptiveBinarize(context, canvas.width, canvas.height);
          const { data } = await worker.recognize(processed);
          text = data.text;
          const extracted = extractFormData(text);
          ocrData = { ...extracted, confidence: Math.round(data.confidence) };
        }

        allRawTexts.push(text);
        allResults.push({
          ...ocrData,
          page: `${i}페이지`,
          checks: checkResults
        });
        
        setProgress(Math.round((i / pdf.numPages) * 100));
      }

      await worker.terminate();
      setResults(allResults);
      setRawTexts(allRawTexts);
      setStatus('done');
      setCurrentStep(4);
    } catch (err: any) {
      console.error(err);
      setError(`오류 발생: ${err.message}`);
      setStatus('error');
    }
  };

  const updateResult = (index: number, field: keyof StructuredFormData, value: any) => {
    const newResults = [...results];
    newResults[index] = { ...newResults[index], [field]: value };
    setResults(newResults);
  };

  const toggleCheck = (resIdx: number, regionName: string) => {
    const newResults = [...results];
    const checks = { ...newResults[resIdx].checks };
    checks[regionName] = !checks[regionName];
    newResults[resIdx].checks = checks;
    setResults(newResults);
  };

  const downloadExcel = () => {
    if (results.length === 0) return;
    const regionNames = regions.map(r => r.name);
    const exportData = results.map(res => {
      const row: any = {
        '페이지': res.page,
        '성명': res.name,
        '연락처': res.phone,
        '생년월일': res.birth,
      };
      regionNames.forEach(name => {
        row[name] = res.checks?.[name] ? '☑ 신청' : '☐ 미신청';
      });
      row['신뢰도'] = `${res.confidence}%`;
      return row;
    });
    
    const worksheet = XLSX.utils.json_to_sheet(exportData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "분석결과");
    XLSX.writeFile(workbook, `연희복지관_범용분석_${new Date().toLocaleDateString('ko-KR').replace(/\s/g,'')}.xlsx`);
  };

  const copyToClipboard = () => {
    if (results.length === 0) return;
    const text = results.map(res => 
      Object.entries(res).map(([k, v]) => {
        if (k === 'checks') return Object.entries(v as any).map(([rn, rv]) => `${rn}: ${rv ? '신청' : '미신청'}`).join('\n');
        return `${k}: ${v}`;
      }).join('\n')
    ).join('\n\n---\n\n');
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Header */}
      <header className="bg-blue-600 text-white px-8 py-4 flex items-center gap-3 shadow-lg z-10">
        <FileText className="w-6 h-6" />
        <h1 className="text-xl font-bold">연희노인복지관 범용 서류 분석기</h1>
        <span className="ml-auto text-sm opacity-80 hidden md:inline">어떤 양식이든 마우스로 지정 → 자동 분석</span>
      </header>

      {/* Steps Bar */}
      <div className="bg-white border-b flex px-8 overflow-x-auto">
        {[
          { id: 1, label: 'PDF 업로드' },
          { id: 2, label: '체크박스 영역 지정' },
          { id: 3, label: '분석 실행' },
          { id: 4, label: '결과 확인 · 저장' }
        ].map((step) => (
          <div 
            key={step.id}
            className={`flex items-center gap-2 px-6 py-4 border-b-4 transition-all whitespace-nowrap ${
              currentStep === step.id ? 'border-blue-600 text-blue-600 font-bold' : 
              currentStep > step.id ? 'border-emerald-500 text-emerald-500' : 'border-transparent text-slate-400'
            }`}
          >
            <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${
              currentStep === step.id ? 'bg-blue-600 text-white' : 
              currentStep > step.id ? 'bg-emerald-500 text-white' : 'bg-slate-200 text-slate-500'
            }`}>
              {currentStep > step.id ? <Check className="w-4 h-4" /> : step.id}
            </div>
            {step.label}
          </div>
        ))}
      </div>

      <main className="flex-1 flex flex-col md:flex-row overflow-hidden">
        {/* Sidebar */}
        <aside className="w-full md:w-80 bg-white border-r overflow-y-auto flex flex-col shrink-0">
          {/* Section 1: Upload */}
          <div className="p-6 border-b">
            <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-4">① PDF 파일</h3>
            <div 
              className="border-2 border-dashed border-slate-200 rounded-xl p-6 text-center hover:border-blue-400 hover:bg-blue-50 transition-all cursor-pointer group"
              onClick={() => document.getElementById('pdf-upload')?.click()}
            >
              <Upload className="w-8 h-8 mx-auto text-slate-300 group-hover:text-blue-500 mb-2" />
              <p className="text-sm font-medium text-slate-600 truncate">
                {file ? file.name : '클릭하여 업로드'}
              </p>
              <input 
                id="pdf-upload" 
                type="file" 
                accept="application/pdf" 
                className="hidden" 
                onChange={handleFileUpload}
              />
            </div>
          </div>

          {/* Section 2: Page Nav */}
          {file && (
            <div className="p-6 border-b bg-slate-50/50">
              <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-4">② 기준 페이지 선택</h3>
              <div className="bg-blue-50 border-l-4 border-blue-500 p-3 mb-4 rounded-r-lg">
                <p className="text-xs text-blue-800 leading-relaxed">
                  첫 번째 페이지를 기준으로 영역을 지정합니다. 모든 페이지에 동일하게 적용됩니다.
                </p>
              </div>
              <div className="flex items-center justify-between gap-4">
                <Button variant="outline" size="sm" onClick={() => changePage(-1)} disabled={currentPage <= 1}>
                  <ChevronLeft className="w-4 h-4" />
                </Button>
                <span className="text-sm font-bold text-slate-700">{currentPage} / {totalPages}</span>
                <Button variant="outline" size="sm" onClick={() => changePage(1)} disabled={currentPage >= totalPages}>
                  <ChevronRight className="w-4 h-4" />
                </Button>
              </div>
            </div>
          )}

          {/* Section 3: Regions */}
          {file && (
            <div className="p-6 border-b">
              <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-4">③ 체크박스 영역 지정</h3>
              <div className="bg-amber-50 border-l-4 border-amber-500 p-3 mb-4 rounded-r-lg">
                <p className="text-xs text-amber-800 leading-relaxed">
                  미리보기에서 <b>드래그</b>하여 체크박스 영역을 선택하세요.
                </p>
              </div>
              
              <div className="space-y-3 mb-4">
                <label className="text-xs font-bold text-slate-500">영역 이름</label>
                <Input 
                  placeholder="예: 라인댄스, 요가..." 
                  value={regionName}
                  onChange={(e) => setRegionName(e.target.value)}
                  className="h-9 text-sm"
                />
              </div>

              <ScrollArea className="h-48 border rounded-lg p-2 bg-slate-50">
                {regions.length > 0 ? (
                  <div className="space-y-2">
                    {regions.map((r, i) => (
                      <div key={i} className="flex items-center gap-2 bg-white p-2 rounded border shadow-sm group">
                        <div className="w-3 h-3 rounded-sm shrink-0" style={{ backgroundColor: r.color }} />
                        <span className="text-xs font-bold flex-1 truncate">{r.name}</span>
                        <span className="text-[10px] text-slate-400">{Math.round(r.x)},{Math.round(r.y)}</span>
                        <button 
                          onClick={() => {
                            const newRegions = [...regions];
                            newRegions.splice(i, 1);
                            setRegions(newRegions);
                            setTimeout(redrawOverlay, 0);
                          }}
                          className="text-slate-300 hover:text-red-500 transition-colors"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="h-full flex items-center justify-center text-slate-400 text-xs italic">
                    지정된 영역이 없습니다.
                  </div>
                )}
              </ScrollArea>
              
              <Button 
                variant="ghost" 
                size="sm" 
                className="w-full mt-2 text-xs text-slate-500 hover:text-red-600"
                onClick={() => {
                  if (confirm('모든 영역을 삭제하시겠습니까?')) {
                    setRegions([]);
                    setTimeout(redrawOverlay, 0);
                  }
                }}
              >
                전체 삭제
              </Button>
            </div>
          )}

          {/* Section 4: Settings */}
          {file && (
            <div className="p-6 border-b bg-slate-50/50">
              <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-4">④ 분석 설정</h3>
              <div className="space-y-4">
                <div className="space-y-2">
                  <div className="flex justify-between items-center">
                    <label className="text-xs font-bold text-slate-500">체크 감도</label>
                    <span className="text-xs font-bold text-blue-600">{threshold}%</span>
                  </div>
                  <input 
                    type="range" 
                    min="3" max="25" 
                    value={threshold} 
                    onChange={(e) => setThreshold(parseInt(e.target.value))}
                    className="w-full h-1.5 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-blue-600"
                  />
                </div>

                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-500">텍스트 OCR 추출</label>
                  <input 
                    type="checkbox" 
                    checked={doOCR} 
                    onChange={(e) => setDoOCR(e.target.checked)}
                    className="w-4 h-4 accent-blue-600"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Section 5: Run */}
          {file && (
            <div className="p-6 mt-auto bg-white border-t">
              <Button 
                className="w-full h-12 text-lg font-bold shadow-lg bg-blue-600 hover:bg-blue-700"
                onClick={runAnalysis}
                disabled={status === 'processing' || regions.length === 0}
              >
                {status === 'processing' ? (
                  <>
                    <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                    분석 중...
                  </>
                ) : (
                  <>
                    <MousePointer2 className="mr-2 h-5 w-5" />
                    전체 분석 시작
                  </>
                )}
              </Button>
              
              {status === 'processing' && (
                <div className="mt-4 space-y-2">
                  <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden border">
                    <motion.div 
                      className="h-full bg-blue-600"
                      initial={{ width: 0 }}
                      animate={{ width: `${progress}%` }}
                    />
                  </div>
                  <p className="text-[10px] text-center text-slate-500 font-bold">{progress}% 완료</p>
                </div>
              )}
            </div>
          )}
        </aside>

        {/* Canvas / Results Area */}
        <div className="flex-1 overflow-auto bg-slate-200 p-8 flex flex-col items-center">
          {currentStep < 4 ? (
            <div className="relative inline-block shadow-2xl bg-white rounded-lg overflow-hidden">
              {!file && (
                <div className="w-[600px] h-[800px] flex flex-col items-center justify-center text-slate-300 space-y-4">
                  <Upload className="w-24 h-24 opacity-20" />
                  <p className="text-xl font-bold">PDF 파일을 업로드하세요</p>
                </div>
              )}
              <canvas ref={previewCanvasRef} className="block max-w-full" />
              <canvas 
                ref={overlayCanvasRef} 
                className="absolute top-0 left-0 cursor-crosshair w-full h-full"
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseUp={handleMouseUp}
                onMouseLeave={handleMouseUp}
              />
            </div>
          ) : (
            <div className="w-full max-w-6xl space-y-6">
              <Card className="shadow-xl border-none overflow-hidden">
                <CardHeader className="bg-white border-b flex flex-row items-center justify-between py-4">
                  <div>
                    <CardTitle className="text-xl flex items-center gap-2">
                      <FileSpreadsheet className="w-6 h-6 text-blue-600" />
                      분석 결과 테이블
                    </CardTitle>
                    <CardDescription>총 {results.length}건의 데이터가 분석되었습니다.</CardDescription>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={copyToClipboard} className="gap-2">
                      {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                      {copied ? '복사됨' : '전체 복사'}
                    </Button>
                    <Button onClick={downloadExcel} className="bg-emerald-600 hover:bg-emerald-700 gap-2">
                      <FileDown className="w-4 h-4" />
                      엑셀 다운로드
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="p-0">
                  <div className="bg-emerald-50 p-3 flex items-center gap-2 text-emerald-800 text-xs font-medium border-b border-emerald-100">
                    <Info className="w-4 h-4" />
                    잘못 인식된 내용은 셀을 직접 클릭해서 수정하세요. 체크 여부도 클릭으로 변경 가능합니다.
                  </div>
                  <ScrollArea className="h-[600px]">
                    <table className="w-full text-sm border-collapse">
                      <thead className="bg-slate-800 text-white sticky top-0 z-20">
                        <tr>
                          <th className="p-3 border-r border-slate-700 w-16">순번</th>
                          {doOCR && (
                            <>
                              <th className="p-3 border-r border-slate-700 text-left">성명</th>
                              <th className="p-3 border-r border-slate-700 text-left">연락처</th>
                              <th className="p-3 border-r border-slate-700 text-left">생년월일</th>
                            </>
                          )}
                          {regions.map(r => (
                            <th key={r.name} className="p-3 border-r border-slate-700">{r.name}</th>
                          ))}
                          {doOCR && <th className="p-3 w-24">신뢰도</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {results.map((res, idx) => (
                          <tr key={idx} className="border-b hover:bg-blue-50/30 transition-colors">
                            <td className="p-3 text-center bg-slate-50 font-bold text-slate-500 border-r">
                              {res.page?.replace('페이지', 'p')}
                            </td>
                            {doOCR && (
                              <>
                                <td className="p-2 border-r">
                                  <Input 
                                    value={res.name} 
                                    onChange={(e) => updateResult(idx, 'name', e.target.value)}
                                    className="h-8 text-xs border-blue-100 bg-blue-50/20 focus:bg-white"
                                  />
                                </td>
                                <td className="p-2 border-r">
                                  <Input 
                                    value={res.phone} 
                                    onChange={(e) => updateResult(idx, 'phone', e.target.value)}
                                    className="h-8 text-xs border-blue-100 bg-blue-50/20 focus:bg-white"
                                  />
                                </td>
                                <td className="p-2 border-r">
                                  <Input 
                                    value={res.birth} 
                                    onChange={(e) => updateResult(idx, 'birth', e.target.value)}
                                    className="h-8 text-xs border-blue-100 bg-blue-50/20 focus:bg-white"
                                  />
                                </td>
                              </>
                            )}
                            {regions.map(r => (
                              <td 
                                key={r.name} 
                                className={`p-3 text-center border-r cursor-pointer transition-all ${res.checks?.[r.name] ? 'bg-blue-50 text-blue-700 font-bold' : 'text-slate-300'}`}
                                onClick={() => toggleCheck(idx, r.name)}
                              >
                                {res.checks?.[r.name] ? '☑ 신청' : '☐ 미신청'}
                              </td>
                            ))}
                            {doOCR && (
                              <td className={`p-3 text-center font-bold ${
                                (res.confidence || 0) >= 85 ? 'text-emerald-600' : 
                                (res.confidence || 0) >= 70 ? 'text-amber-600' : 'text-red-600'
                              }`}>
                                {res.confidence}%
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </ScrollArea>
                </CardContent>
              </Card>
              
              <div className="flex justify-center">
                <Button 
                  variant="outline" 
                  onClick={() => setCurrentStep(2)}
                  className="gap-2"
                >
                  <ChevronLeft className="w-4 h-4" />
                  영역 수정하러 가기
                </Button>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
