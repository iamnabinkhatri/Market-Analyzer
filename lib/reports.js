export const storageEnabled = () => Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN);

export async function redis(...command) {
  try {
    const response = await fetch(process.env.UPSTASH_REDIS_REST_URL, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + process.env.UPSTASH_REDIS_REST_TOKEN,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(command),
      redirect: 'error',
      signal: AbortSignal.timeout(4000)
    });
    const body = await response.json();
    if (!response.ok || body.error) throw new Error();
    return body.result;
  } catch {
    throw new Error('Report storage is unavailable. Check the Upstash settings.');
  }
}
