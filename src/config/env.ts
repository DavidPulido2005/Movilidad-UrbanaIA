import dotenv from 'dotenv';

dotenv.config();

export interface AppConfig {
  port: number;
  aiProvider: string;
  aiApiKey: string;
  aiModel: string;
  geoProvider: string;
  geoApiKey: string;
  geoUserAgent: string;
}

export function loadConfig(): AppConfig {
  const aiApiKey = process.env.GEMINI_API_KEY || process.env.AI_API_KEY || '';
  return {
    port: Number(process.env.PORT ?? '3000'),
    aiProvider: process.env.AI_PROVIDER ?? 'gemini',
    aiApiKey,
    aiModel: process.env.AI_MODEL || 'gemini-3.5-flash-lite',
    geoProvider: process.env.GEO_PROVIDER ?? 'nominatim',
    geoApiKey: process.env.GEO_API_KEY ?? '',
    geoUserAgent: process.env.GEO_USER_AGENT ?? 'movilidad-urbana-ia/0.1',
  };
}
