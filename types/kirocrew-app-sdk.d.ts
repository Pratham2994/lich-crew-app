// The host provides @kirocrew/app-sdk at runtime. These types are loose on purpose.
declare module "@kirocrew/app-sdk" {
  export function verifyProxyRequest(req: any): any;
  export function sendNotification(...args: any[]): any;
  export function dispatchAgent(...args: any[]): any;
  export function getAppDataDir(...args: any[]): any;
  export function getAppConfig(...args: any[]): any;
}
