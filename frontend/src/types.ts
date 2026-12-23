export type KnittingMethod = 'intarsia' | 'filet';

export interface User {
  id: string;
  login: string;
}

export interface SourceInfo {
  id: string;
  filename: string;
  extension: 'png' | 'jpg' | 'jpeg';
  width: number;
  height: number;
  size: number;
  message: string;
}

export interface PatternParameters {
  res_width: number;
  res_height: number;
  method_knitting: KnittingMethod;
}

export interface ChartInfo extends PatternParameters {
  legend: string[];
}

export interface PatternInfo extends ChartInfo {
  id: string;
  imageId: string;
  filename: string;
  width: number;
  height: number;
  size: number;
  legendHeight: number;
  algorithmVersion: string;
  saved: boolean;
  save_pending?: boolean;
  preview_url: string;
  download_url: string;
  message: string;
}

export interface HistoryEntry extends ChartInfo {
  id: string;
  image_id: string;
  filename: string;
  original_filename: string;
  original_width: number;
  original_height: number;
  original_size: number;
  legend_height: number;
  byte_size: number;
  algorithm_version: string;
  created_at: string;
}

export interface SourceImage {
  info: SourceInfo;
  file: File;
}

export interface GeneratedPattern {
  info: PatternInfo;
  preview: Blob | null;
  saveFailed?: boolean;
}

export type Route = 'constructor' | 'history';
export type AuthMode = 'login' | 'register';
export type AuthIntent = 'account' | 'history' | 'download';
export interface AuthState {
  mode: AuthMode;
  intent: AuthIntent;
}
