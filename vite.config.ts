import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { benhermesApiPlugin } from './server/apiRouter';
import { calcularIsoVersaoBenhermes } from './server/versaoSistema';

const CAMINHOS_IGNORADOS_HMR = ['/dist/', '/node_modules/', '/data/', '/.git/', '/coverage/'];

function benhermesVersionPlugin(): Plugin {
  return {
    name: 'benhermes-version-plugin',
    enforce: 'pre',
    transform(code, id) {
      const normalizedId = id.replace(/\\/g, '/');
      if (!normalizedId.endsWith('/src/utils/versao.ts')) {
        return null;
      }
      if (!code.includes('__BENHERMES_VERSION_ISO__')) {
        return null;
      }
      return {
        code: code.replace(/\b__BENHERMES_VERSION_ISO__\b/g, JSON.stringify(calcularIsoVersaoBenhermes())),
        map: null,
      };
    },
    handleHotUpdate({ file, server }) {
      const normalizedFile = file.replace(/\\/g, '/');
      if (CAMINHOS_IGNORADOS_HMR.some((trecho) => normalizedFile.includes(trecho))) {
        return;
      }
      for (const mod of server.moduleGraph.idToModuleMap.values()) {
        if (mod.id && mod.id.replace(/\\/g, '/').endsWith('/src/utils/versao.ts')) {
          server.moduleGraph.invalidateModule(mod);
        }
      }
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig({
  server: {
    host: true,
    allowedHosts: [
      'popular-eternity-creamer.ngrok-free.dev',
      '.ngrok-free.dev',
      '.ngrok-free.app',
      '.ngrok.io',
    ],
  },
  preview: {
    host: true,
    allowedHosts: [
      'popular-eternity-creamer.ngrok-free.dev',
      '.ngrok-free.dev',
      '.ngrok-free.app',
      '.ngrok.io',
    ],
  },
  // benhermesApiPlugin: atende /api/* (auth, usuários, relatórios, whatsapp, feriados, escala, relatorio-ura e argus)
  plugins: [benhermesVersionPlugin(), react(), benhermesApiPlugin()],
  define: {
    __BENHERMES_VERSION_ISO__: JSON.stringify(calcularIsoVersaoBenhermes()),
  },
  // @ts-ignore vitest config
  test: {
    testTimeout: 15000,
  },
  build: {
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/exceljs')) {
            return 'vendor-exceljs';
          }
          if (id.includes('node_modules/xlsx')) {
            return 'vendor-xlsx';
          }
          if (id.includes('node_modules/lucide-react')) {
            return 'vendor-icons';
          }
        },
      },
    },
  },
});
