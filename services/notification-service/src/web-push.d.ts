declare module 'web-push' {
  type Subscription = { endpoint: string; keys: { p256dh: string; auth: string } };
  type Options = { TTL?: number; urgency?: 'very-low' | 'low' | 'normal' | 'high'; vapidDetails: { subject: string; publicKey: string; privateKey: string } };
  export function generateVAPIDKeys(): { publicKey: string; privateKey: string };
  export function generateRequestDetails(subscription: Subscription, payload: string, options: Options): { method: string; endpoint: string; headers: Record<string, string | number>; body: Buffer };
}
