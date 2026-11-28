export interface Candle {
  /** Trading day in IST, YYYY-MM-DD */
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface Constituent {
  symbol: string;
  company: string;
  industry: string;
}
