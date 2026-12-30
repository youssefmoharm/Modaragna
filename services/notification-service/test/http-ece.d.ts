declare module 'http_ece' {
  const ece: { decrypt(body: Uint8Array, options: { version: 'aes128gcm'; privateKey: import('node:crypto').ECDH; authSecret: string }): Buffer };
  export default ece;
}
