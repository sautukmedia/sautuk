import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import PostRead from '../src/pages/PostRead';
import PostsManager from '../src/pages/admin/PostsManager';
import { deletePost, getPost, getPosts } from '../src/services/api';
import { speechText } from '../src/services/speech-text';
import { useToastStore } from '../src/store/useToastStore';

vi.mock('../src/services/api', () => ({ apiFetch: vi.fn(), getPost: vi.fn(), getPosts: vi.fn(async () => []), deletePost: vi.fn() }));
vi.mock('framer-motion', () => ({ useScroll: () => ({ scrollYProgress: 0 }), useSpring: () => 0, motion: new Proxy({}, { get: (_target, tag: string) => (props: Record<string, unknown>) => React.createElement(tag, Object.fromEntries(Object.entries(props).filter(([key]) => !['style', 'initial', 'animate', 'whileInView', 'whileHover', 'viewport', 'transition'].includes(key)))) }) }));

const article = { id: 'p', slug: 'p', title: 'Story', content: '<p>Tom &amp; Jerry&nbsp;&mdash; here</p>', createdAt: '2026-10-20T00:00:00Z', updatedAt: '2026-10-20T00:00:00Z' };
let speak: ReturnType<typeof vi.fn>;
beforeEach(() => {
  speak = vi.fn();
  vi.stubGlobal('speechSynthesis', { speak, cancel: vi.fn() });
  vi.stubGlobal('SpeechSynthesisUtterance', class { text: string; constructor(text: string) { this.text = text; } });
  useToastStore.setState({ toasts: [] });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.mocked(getPost).mockReset(); });

it('turns article HTML into readable speech text with entities decoded', () => {
  expect(speechText('Title', '<h2>Heading</h2><p>Tom &amp; Jerry&nbsp;&mdash; here<br>next</p><script>alert(1)</script>'))
    .toBe('Title. Heading. Tom & Jerry — here. next.');
});

it('keeps reading when the same article is refreshed instead of restarting from the top', async () => {
  vi.mocked(getPost).mockResolvedValue(article as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/posts/p']}><Routes><Route path="/posts/:slug" element={<PostRead />} /></Routes></MemoryRouter></QueryClientProvider>);
  fireEvent.click(await screen.findByRole('button', { name: /लेख सुनें/ }));
  expect(speak).toHaveBeenCalledTimes(1);
  expect((speak.mock.calls[0][0] as { text: string }).text).toBe('Story. Tom & Jerry — here.');
  // Pre-rendered data being replaced by the API response changes the object, not the article.
  await act(async () => { client.setQueryData(['post', 'p'], { ...article, content: '<p>Tom &amp; Jerry — here</p>' }); });
  expect(speak).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: /सुनना बंद करें/ })).toBeTruthy();
});

it('tells the admin when deleting a post fails', async () => {
  vi.mocked(getPosts).mockResolvedValue([{ ...article, status: 'DRAFT', featured: false, excerpt: '', featuredImage: null, categoryId: null, category: null, tags: [], analytics: [] }]);
  vi.mocked(deletePost).mockRejectedValue(new Error('Server unavailable'));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><PostsManager onCreateClick={vi.fn()} onEditClick={vi.fn()} /></QueryClientProvider>);
  fireEvent.click(await screen.findByTitle('लेख हटाएं'));
  fireEvent.click(screen.getByRole('button', { name: 'हां, हटाएं (Delete)' }));
  await waitFor(() => expect(useToastStore.getState().toasts).toContainEqual(
    expect.objectContaining({ type: 'error', message: 'लेख हटाने में विफल: Server unavailable' }),
  ));
});
