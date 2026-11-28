export type IndexGroup = "broad" | "sector" | "crypto";

export interface IndexDef {
  code: string;
  name: string;
  /** File name under https://archives.nseindia.com/content/indices/ ("" for fixed lists such as crypto) */
  file: string;
  group: IndexGroup;
}

export const INDICES: IndexDef[] = [
  { code: "NIFTY50", name: "NIFTY 50", file: "ind_nifty50list.csv", group: "broad" },
  { code: "NIFTYNEXT50", name: "NIFTY Next 50", file: "ind_niftynext50list.csv", group: "broad" },
  { code: "NIFTY100", name: "NIFTY 100", file: "ind_nifty100list.csv", group: "broad" },
  { code: "NIFTY200", name: "NIFTY 200", file: "ind_nifty200list.csv", group: "broad" },
  { code: "NIFTY500", name: "NIFTY 500", file: "ind_nifty500list.csv", group: "broad" },
  { code: "MIDCAP150", name: "NIFTY Midcap 150", file: "ind_niftymidcap150list.csv", group: "broad" },
  { code: "SMALLCAP250", name: "NIFTY Smallcap 250", file: "ind_niftysmallcap250list.csv", group: "broad" },

  { code: "BANK", name: "NIFTY Bank", file: "ind_niftybanklist.csv", group: "sector" },
  { code: "PVTBANK", name: "NIFTY Private Bank", file: "ind_nifty_privatebanklist.csv", group: "sector" },
  { code: "PSUBANK", name: "NIFTY PSU Bank", file: "ind_niftypsubanklist.csv", group: "sector" },
  { code: "FINANCE", name: "NIFTY Financial Services", file: "ind_niftyfinancelist.csv", group: "sector" },
  { code: "IT", name: "NIFTY IT", file: "ind_niftyitlist.csv", group: "sector" },
  { code: "PHARMA", name: "NIFTY Pharma", file: "ind_niftypharmalist.csv", group: "sector" },
  { code: "HEALTHCARE", name: "NIFTY Healthcare", file: "ind_niftyhealthcarelist.csv", group: "sector" },
  { code: "AUTO", name: "NIFTY Auto", file: "ind_niftyautolist.csv", group: "sector" },
  { code: "FMCG", name: "NIFTY FMCG", file: "ind_niftyfmcglist.csv", group: "sector" },
  { code: "METAL", name: "NIFTY Metal", file: "ind_niftymetallist.csv", group: "sector" },
  { code: "REALTY", name: "NIFTY Realty", file: "ind_niftyrealtylist.csv", group: "sector" },
  { code: "ENERGY", name: "NIFTY Energy", file: "ind_niftyenergylist.csv", group: "sector" },
  { code: "OILGAS", name: "NIFTY Oil & Gas", file: "ind_niftyoilgaslist.csv", group: "sector" },
  { code: "MEDIA", name: "NIFTY Media", file: "ind_niftymedialist.csv", group: "sector" },
  { code: "CONSDUR", name: "NIFTY Consumer Durables", file: "ind_niftyconsumerdurableslist.csv", group: "sector" },
  { code: "INFRA", name: "NIFTY Infrastructure", file: "ind_niftyinfralist.csv", group: "sector" },
  { code: "PSE", name: "NIFTY PSE", file: "ind_niftypselist.csv", group: "sector" },

  { code: "CRYPTO", name: "Crypto: BTC · ETH · Gold coin (USDT perps)", file: "", group: "crypto" },
];

export function getIndex(code: string): IndexDef | undefined {
  return INDICES.find((i) => i.code === code);
}

export const isCryptoIndex = (code: string) => getIndex(code)?.group === "crypto";
