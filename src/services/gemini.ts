import { GoogleGenAI, Type } from "@google/genai";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

export interface StructuredFormData {
  name?: string;
  age?: string;
  phone?: string;
  address?: string;
  programName?: string;
  applicationDate?: string;
  otherDetails?: string;
  page?: string;
  lineDance?: string;
  birth?: string;
  confidence?: number;
  checks?: Record<string, boolean>; // For dynamic checkbox regions
}

export async function structureOCRText(ocrText: string): Promise<StructuredFormData> {
  const response = await ai.models.generateContent({
    model: "gemini-3-flash-preview",
    contents: `Extract and structure the following text from a scanned program application form. 
    The text is in Korean. Please extract:
    - Name (성명/이름)
    - Age (나이)
    - Phone Number (연락처/전화번호)
    - Address (주소)
    - Program Name (신청 프로그램명/프로그램)
    - Application Date (신청일)
    - Other Details (기타 특이사항)

    OCR Text:
    ${ocrText}`,
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING },
          age: { type: Type.STRING },
          phone: { type: Type.STRING },
          address: { type: Type.STRING },
          programName: { type: Type.STRING },
          applicationDate: { type: Type.STRING },
          otherDetails: { type: Type.STRING },
        },
      },
    },
  });

  try {
    return JSON.parse(response.text);
  } catch (e) {
    console.error("Failed to parse Gemini response", e);
    return {};
  }
}
