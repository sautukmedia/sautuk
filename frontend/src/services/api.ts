import { useAuthStore } from '../store/useAuthStore';
import type { Post, PostSummary } from './types';
import { apiRequestUrl } from './api-config';

const requestUrl = (path: string) => apiRequestUrl(path, import.meta.env.VITE_API_URL, import.meta.env.PROD);

interface RequestOptions extends RequestInit {
  skipAuth?: boolean;
}

let activeRefreshPromise: Promise<string | null> | null = null;

async function refreshAccessToken(): Promise<string | null> {
  if (activeRefreshPromise) {
    return activeRefreshPromise;
  }

  activeRefreshPromise = (async () => {
    const { setAuth, clearAuth } = useAuthStore.getState();
    try {
      const refreshRes = await fetch(requestUrl('/auth/refresh'), {
        method: 'POST',
        credentials: 'include',
      });

      if (refreshRes.ok) {
        const refreshData = await refreshRes.json();
        setAuth(refreshData.accessToken, refreshData.user);
        return refreshData.accessToken as string;
      } else {
        clearAuth();
        return null;
      }
    } catch {
      clearAuth();
      return null;
    } finally {
      activeRefreshPromise = null;
    }
  })();

  return activeRefreshPromise;
}

export async function apiFetch(path: string, options: RequestOptions = {}): Promise<Response> {
  const { accessToken } = useAuthStore.getState();
  
  const headers = new Headers(options.headers || {});
  
  if (accessToken && !options.skipAuth) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }
  
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  // Include credentials (cookies) for all requests to enable cookie storage for refresh tokens
  options.credentials = 'include';

  const url = requestUrl(path);
  const response = await fetch(url, { ...options, headers });

  // If unauthorized and we have an active session, attempt single-flight automatic token refresh
  if (response.status === 401 && accessToken && !options.skipAuth) {
    const newAccessToken = await refreshAccessToken();
    if (newAccessToken) {
      // Retry the original request with the fresh token
      const retryHeaders = new Headers(options.headers || {});
      retryHeaders.set('Authorization', `Bearer ${newAccessToken}`);
      if (options.body && !(options.body instanceof FormData) && !retryHeaders.has('Content-Type')) {
        retryHeaders.set('Content-Type', 'application/json');
      }
      return fetch(url, { ...options, headers: retryHeaders, credentials: 'include' });
    }
  }

  return response;
}

export async function getPosts(filters: { categoryId?: string; tagId?: string; q?: string; status?: string; featured?: boolean; popular?: boolean; page?: number; limit?: number } = {}): Promise<PostSummary[]> {
  const params = new URLSearchParams();
  if (filters.categoryId) params.append('categoryId', filters.categoryId);
  if (filters.tagId) params.append('tagId', filters.tagId);
  if (filters.q) params.append('q', filters.q);
  if (filters.status) params.append('status', filters.status);
  if (filters.featured !== undefined) params.append('featured', String(filters.featured));
  if (filters.popular !== undefined) params.append('popular', String(filters.popular));
  if (filters.page !== undefined) params.append('page', String(filters.page));
  if (filters.limit !== undefined) params.append('limit', String(filters.limit));
  
  const queryStr = params.toString() ? `?${params.toString()}` : '';
  const res = await apiFetch(`/posts${queryStr}`);
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to fetch posts');
  }
  return res.json();
}

// Fetch single post by ID or Slug (public or admin)
export async function getPost(idOrSlug: string): Promise<Post> {
  let res = await apiFetch(`/posts/${idOrSlug}`);
  // Drafts are hidden (404) without a session. A new tab, such as the admin
  // preview link, starts with no in-memory token, so restore it from the
  // refresh cookie once and retry before treating the article as missing.
  if (res.status === 404 && !useAuthStore.getState().accessToken && (await refreshAccessToken())) {
    res = await apiFetch(`/posts/${idOrSlug}`);
  }
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to fetch post');
  }
  return res.json();
}

// Create Post (Admin only)
export async function createPost(postData: Record<string, unknown>) {
  const res = await apiFetch('/posts', {
    method: 'POST',
    body: JSON.stringify(postData),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to create post');
  }
  return res.json();
}

// Update Post (Admin only)
export async function updatePost(id: string, postData: Record<string, unknown>) {
  const res = await apiFetch(`/posts/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(postData),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to update post');
  }
  return res.json();
}

// Delete Post (Admin only)
export async function deletePost(id: string) {
  const res = await apiFetch(`/posts/${id}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.message || 'Failed to delete post');
  }
  return res.json();
}

