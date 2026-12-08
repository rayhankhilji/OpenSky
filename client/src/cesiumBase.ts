// Must be imported before anything touches Cesium so workers & assets resolve.
declare const CESIUM_BASE_URL: string;
(window as unknown as { CESIUM_BASE_URL: string }).CESIUM_BASE_URL = new URL(CESIUM_BASE_URL, document.baseURI).href;
export {};
