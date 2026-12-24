import { api } from './api';

export function documentError(file) {
  if (!['image/jpeg', 'image/png'].includes(file.type) || !file.size || file.size > 2097152)
    return 'Choose a JPEG or PNG up to 2 MB.';
}

export function submitDocument(item, file, token) {
  return api.post('/api/verification/' + item.type + '/' + item.id, file, {
    timeout: 30000,
    headers: {
      'Content-Type': file.type,
      ...(token ? { 'X-Verification': token } : {}),
    },
  });
}

export const outdatedServer = 'This server does not support verification. Open the updated hospital portal or restart the demo with the latest code.';
export function verificationError(error, fallback) {
  if (error.response?.status === 404 && typeof error.response.data === 'string' && error.response.data.includes('Cannot ')) return outdatedServer;
  return error.response?.data?.error || error.response?.data?.message || fallback;
}
