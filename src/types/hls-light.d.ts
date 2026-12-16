// A hls.js „light” csomagjának (csak HLS lejátszás) ugyanaz az API-ja, mint a teljesnek – a csomag ehhez nem ad külön típusleírást.
declare module 'hls.js/light' {
  export * from 'hls.js';
  export { default } from 'hls.js';
}
