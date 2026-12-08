# Cryptocurrency Exchange Discovery & Integration Report

_Generated after real-world live connectivity testing of official public REST & WebSocket endpoints (zero API keys, zero HTML scraping)._

## Live Probe Summary (25 Official Public Exchanges Evaluated)

| Exchange | Slug | Compatibility Classification | REST Base URL | WebSocket Endpoint | Auth Required | Candles | Order Book | Observed Live Result |
|---|---|---|---|---|---|---|---|---|
| Binance | `binance` | **Fully Compatible** | `https://data-api.binance.vision` (fallback `https://api.binance.com`) | `wss://data-stream.binance.vision/ws` | No | 1m–1w | Yes | REST HTTP 200 (~353ms), live WS ticker verified |
| Coinbase Exchange | `coinbase` | **Fully Compatible** | `https://api.exchange.coinbase.com` | `wss://ws-feed.exchange.coinbase.com` | No | 1m, 5m, 15m, 1h, 1d | Yes | REST HTTP 200 (~353ms), WS ticker verified |
| Kraken | `kraken` | **Fully Compatible** | `https://api.kraken.com` | `wss://ws.kraken.com/v2` | No | 1m–1w | Yes | REST HTTP 200 (~308ms), WS v2 verified |
| OKX | `okx` | **Fully Compatible** | `https://www.okx.com` | `wss://ws.okx.com/ws/v5/public` | No | 1m–1w | Yes | REST HTTP 200 (~270ms), WS port 443 verified |
| Bybit | `bybit` | **Fully Compatible** | `https://api.bybit.com` | `wss://stream.bybit.com/v5/public/spot` | No | 1m–1w | Yes | REST HTTP 200 (~342ms), WS spot verified |
| KuCoin | `kucoin` | **Fully Compatible** | `https://api.kucoin.com` | Dynamic via `POST /api/v1/bullet-public` (`wss://ws-api-spot.kucoin.com/`) | No | 1m–1w | Yes | REST HTTP 200 (~334ms), dynamic bullet token HTTP 200 verified |
| Gate.io | `gateio` | **Fully Compatible** | `https://api.gateio.ws` | `wss://api.gateio.ws/ws/v4/` | No | 1m–1w | Yes | REST HTTP 200 (~734ms), WS v4 verified |
| Bitget | `bitget` | **Fully Compatible** | `https://api.bitget.com` | `wss://ws.bitget.com/v2/ws/public` | No | 1m–1w | Yes | REST HTTP 200 (~435ms), WS v2 verified |
| HTX | `htx` | **Fully Compatible** | `https://api.huobi.pro` | `wss://api.huobi.pro/ws` (gzip binary) | No | 1m–1w | Yes | REST HTTP 200 (~814ms), WS gzip + ping/pong verified |
| Bitfinex | `bitfinex` | **Fully Compatible** | `https://api-pub.bitfinex.com` | `wss://api-pub.bitfinex.com/ws/2` | No | 1m–1w | Yes | REST HTTP 200 (~506ms), WS v2 channel map verified |
| Gemini | `gemini` | **Fully Compatible** | `https://api.gemini.com` | `wss://api.gemini.com/v2/marketdata` | No | 1m, 5m, 15m, 1h, 1d | Yes | REST HTTP 200 (~2296ms), WS verified |
| WhiteBIT | `whitebit` | **Fully Compatible** | `https://whitebit.com` | `wss://api.whitebit.com/ws` | No | 1m–1w | Yes | REST HTTP 200 (~658ms), WS verified |
| Bitstamp | `bitstamp` | **Fully Compatible** | `https://www.bitstamp.net` | `wss://ws.bitstamp.net` | No | 1m–1d | Yes | REST HTTP 200 (~1100ms), WS verified |
| BingX | `bingx` | **Fully Compatible** | `https://open-api.bingx.com` | `wss://open-api-ws.bingx.com/market` (gzip) | No | 1m–1w | Yes | REST HTTP 200 (~777ms), WS gzip verified |
| Poloniex | `poloniex` | **Fully Compatible** | `https://api.poloniex.com` | `wss://ws.poloniex.com/ws/public` | No | 1m–1w | Yes | REST HTTP 200 (~1056ms), WS verified |
| Upbit | `upbit` | **Fully Compatible** | `https://api.upbit.com` | `wss://api.upbit.com/websocket/v1` | No | 1m–1w | Yes | REST HTTP 200 (~829ms), WS verified |
| LBank | `lbank` | **Fully Compatible** | `https://api.lbkex.com` | `wss://www.lbkex.net/ws/V2/` | No | 1m–1w | Yes | REST HTTP 200 (~1313ms), WS verified |
| HitBTC | `hitbtc` | **Fully Compatible** | `https://api.hitbtc.com` | `wss://api.hitbtc.com/api/3/ws/public` | No | 1m–1w | Yes | REST HTTP 200 (~1477ms), WS verified |
| Phemex | `phemex` | **Partially Compatible** | `https://api.phemex.com` | `wss://ws.phemex.com` | No | Excluded (REST kline params) | Yes | REST 200 ticker/book (`Ep` 1e8 scale) + WS verified |
| MEXC | `mexc` | **REST Only** | `https://api.mexc.com` | Deprecated plaintext JSON miniTicker (`Blocked!`) | No | 1m–1w | Yes | REST v3 HTTP 200 verified (~1054ms); WS disabled |
| WOO X | `woox` | **REST Only** | `https://api.woo.org` | Requires per-app WS stream key | No | 1m–1w | Yes | REST trades/candles/book HTTP 200 verified |
| CoinEx | `coinex` | **WebSocket Only / Challenge** | `https://api.coinex.com` | `wss://socket.coinex.com/v2/spot` | No | N/A | N/A | REST returned HTTP 503 challenge; WS open |
| BitMart | `bitmart` | **WebSocket Only / Timeout** | `https://api-cloud.bitmart.com` | `wss://ws-manager-compress.bitmart.com/api?protocol=1.1` | No | N/A | N/A | REST timed out (`status 0`); WS open |
| Crypto.com Exchange | `cryptocom` | **Temporarily Unavailable** | `https://api.crypto.com` | `wss://stream.crypto.com/exchange/v1/market` | No | N/A | N/A | Excluded due to HTTP 403 Cloudflare/WAF block from host |
| AscendEX | `ascendex` | **Temporarily Unavailable** | `https://ascendex.com` | `wss://ascendex.com/1/api/pro/v1/stream` | No | N/A | N/A | Excluded due to HTTP 403 CloudFront edge block |

## Governance & Excluded Provider Policy
- Exchanges returning HTTP 403/451/503 WAF/edge blocks (`Crypto.com`, `AscendEX`, `CoinEx` REST) or timeouts (`BitMart` REST) are kept out of the active default pool in PostgreSQL and flagged with `PENDING_REVIEW` / `TEMPORARILY_UNAVAILABLE`.
- No scraping or restriction-bypass mechanisms are ever used. Re-evaluation is supported inside `/admin/exchanges` -> **Discovery & Compatibility**.
