import { request, getActiveProfileName, getApiKey, getBaseUrlValue } from '../client'
import { fetchAuthenticatedBlob } from './binary-content'
import type { FileEntry, FileListResult } from './workspace-files'
export type { FileEntry, FileListResult, GitFileStatus, WorkspaceFileDiff } from './workspace-files'

export interface FileStat {
  name: string
  path: string
  absolutePath?: string
  isDir: boolean
  size: number
  modTime: string
  permissions?: string
}

function normalizeProfile(profile?: string | null): string | null {
  const value = typeof profile === 'string' ? profile.trim() : ''
  return value || null
}

function appendProfile(params: URLSearchParams, profile?: string | null): void {
  const value = normalizeProfile(profile)
  if (value) params.set('profile', value)
}

export async function listFiles(path: string = '', profile?: string | null): Promise<FileListResult> {
  const params = new URLSearchParams()
  if (path) params.set('path', path)
  appendProfile(params, profile)
  const query = params.toString()
  return request<{ entries: FileEntry[]; path: string }>(`/api/studio/files/list${query ? `?${query}` : ''}`)
}

export async function statFile(path: string, profile?: string | null): Promise<FileStat> {
  const params = new URLSearchParams({ path })
  appendProfile(params, profile)
  return request<FileStat>(`/api/studio/files/stat?${params.toString()}`)
}

export async function readFile(path: string, profile?: string | null): Promise<{ content: string; path: string; size: number }> {
  const params = new URLSearchParams({ path })
  appendProfile(params, profile)
  return request<{ content: string; path: string; size: number }>(`/api/studio/files/read?${params.toString()}`)
}

export async function writeFile(path: string, content: string, profile?: string | null): Promise<void> {
  await request<{ ok: boolean }>('/api/studio/files/write', {
    method: 'PUT',
    body: JSON.stringify({ path, content, profile: normalizeProfile(profile) || undefined }),
  })
}

export async function deleteFile(path: string, recursive: boolean = false, profile?: string | null): Promise<void> {
  await request<{ ok: boolean }>('/api/studio/files/delete', {
    method: 'DELETE',
    body: JSON.stringify({ path, recursive, profile: normalizeProfile(profile) || undefined }),
  })
}

export async function renameFile(oldPath: string, newPath: string, profile?: string | null): Promise<void> {
  await request<{ ok: boolean }>('/api/studio/files/rename', {
    method: 'POST',
    body: JSON.stringify({ oldPath, newPath, profile: normalizeProfile(profile) || undefined }),
  })
}

export async function mkDir(path: string, profile?: string | null): Promise<void> {
  await request<{ ok: boolean }>('/api/studio/files/mkdir', {
    method: 'POST',
    body: JSON.stringify({ path, profile: normalizeProfile(profile) || undefined }),
  })
}

export async function copyFile(srcPath: string, destPath: string, profile?: string | null): Promise<void> {
  await request<{ ok: boolean }>('/api/studio/files/copy', {
    method: 'POST',
    body: JSON.stringify({ srcPath, destPath, profile: normalizeProfile(profile) || undefined }),
  })
}

/**
 * Upload files one by one over XHR so per-file progress (bytes sent vs total)
 * can be reported and re-shown in the UI. fetch() cannot expose upload progress.
 */
export interface UploadProgressState {
  sentBytes: number
  totalBytes: number
  currentFileIndex: number
  fileCount: number
}

/** Upload files one by one over XHR so per-file progress (bytes sent vs total)
 * can be reported and re-shown in the UI. fetch() cannot expose upload progress.
 */
export async function uploadFilesWithProgress(
  targetDir: string,
  files: File[],
  profile: string | null | undefined,
  onProgress: (sentBytes: number, totalBytes: number, currentFileIndex: number) => void,
): Promise<{ name: string; path: string }[]> {
  const base = getBaseUrlValue()
  const params = new URLSearchParams()
  if (targetDir) params.set('path', targetDir)
  appendProfile(params, profile)
  const query = params.toString()
  const url = `${base}/api/studio/files/upload${query ? `?${query}` : ''}`
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0)
  const uploaded: { name: string; path: string }[] = []
  let sentBase = 0

  for (let index = 0; index < files.length; index += 1) {
    const file = files[index]
    const formData = new FormData()
    formData.append('file', file)

    const headers: Record<string, string> = {}
    const token = getApiKey()
    if (token) headers['Authorization'] = `Bearer ${token}`
    const explicitProfile = normalizeProfile(profile)
    const profileName = explicitProfile || getActiveProfileName()
    if (profileName && !explicitProfile) headers['X-Hermes-Profile'] = profileName

    const result = await new Promise<{ name: string; path: string }[]>((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      xhr.open('POST', url)
      for (const [key, value] of Object.entries(headers)) xhr.setRequestHeader(key, value)
      xhr.upload.onprogress = event => {
        if (!event.lengthComputable) return
        onProgress(sentBase + event.loaded, totalBytes, index)
      }
      xhr.onerror = () => reject(new Error('Upload failed'))
      xhr.onload = () => {
        if (xhr.status < 200 || xhr.status >= 300) {
          let message = `Upload failed: ${xhr.status}`
          try {
            const body = JSON.parse(xhr.responseText)
            message = body.error || message
          } catch { /* keep default */ }
          reject(new Error(message))
          return
        }
        try {
          const data = JSON.parse(xhr.responseText)
          resolve(data.files || [])
        } catch {
          reject(new Error('Upload failed: invalid response'))
        }
      }
      xhr.send(formData)
    })
    uploaded.push(...result)
    sentBase += file.size
    onProgress(sentBase, totalBytes, index)
  }

  return uploaded
}

export async function uploadFiles(targetDir: string, files: File[], profile?: string | null): Promise<{ name: string; path: string }[]> {
  const base = getBaseUrlValue()
  const formData = new FormData()
  for (const file of files) {
    formData.append('file', file)
  }
  const params = new URLSearchParams()
  if (targetDir) params.set('path', targetDir)
  appendProfile(params, profile)
  const query = params.toString()
  const url = `${base}/api/studio/files/upload${query ? `?${query}` : ''}`

  const headers: Record<string, string> = {}
  const token = getApiKey()
  if (token) headers['Authorization'] = `Bearer ${token}`
  const explicitProfile = normalizeProfile(profile)
  const profileName = explicitProfile || getActiveProfileName()
  if (profileName && !explicitProfile) headers['X-Hermes-Profile'] = profileName

  const res = await fetch(url, { method: 'POST', headers, body: formData })
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }))
    throw new Error(body.error || `Upload failed: ${res.status}`)
  }
  const data = await res.json()
  return data.files
}

export async function uploadRuntimeFiles(files: File[]): Promise<{ name: string; path: string }[]> {
  const base = getBaseUrlValue()
  const formData = new FormData()
  for (const file of files) {
    formData.append('file', file)
  }

  const headers: Record<string, string> = {}
  const token = getApiKey()
  if (token) headers.Authorization = `Bearer ${token}`
  const profileName = getActiveProfileName()
  if (profileName) headers['X-Hermes-Profile'] = profileName

  const res = await fetch(`${base}/api/studio/uploads`, { method: 'POST', headers, body: formData })
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }))
    throw new Error(body.error || `Upload failed: ${res.status}`)
  }
  const data = await res.json()
  return data.files
}

export function getFileDownloadUrl(relativePath: string, fileName?: string, profile?: string | null): string {
  const base = getBaseUrlValue()
  const params = new URLSearchParams({ path: relativePath })
  if (fileName) params.set('name', fileName)
  const explicitProfile = normalizeProfile(profile)
  const profileName = profile === undefined ? getActiveProfileName() : explicitProfile
  if (profileName) params.set('profile', profileName)
  const token = getApiKey()
  if (token) params.set('token', token)
  return `${base}/api/studio/files/download?${params.toString()}`
}

export async function fetchFilePreviewBlob(
  path: string,
  profile?: string | null,
  signal?: AbortSignal,
): Promise<Blob> {
  const params = new URLSearchParams({ path })
  appendProfile(params, profile)
  return fetchAuthenticatedBlob(`/api/studio/files/preview?${params}`, { profile, signal })
}
