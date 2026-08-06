/// <reference types="vite/client" />
import type { PrompterApi } from '../../preload'

declare global {
  interface Window {
    prompterApi: PrompterApi
  }
}

export {}
