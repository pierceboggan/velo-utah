import {defineConfig} from '@playwright/test'

export default defineConfig({
  testDir:'./tests',
  fullyParallel:false,
  workers:1,
  forbidOnly:!!process.env.CI,
  retries:process.env.CI ? 1 : 0,
  timeout:180000,
  expect:{timeout:30000},
  reporter:[['list'],['html',{open:'never'}]],
  use:{
    baseURL:'http://127.0.0.1:4173',
    viewport:{width:960,height:540},
    // Limit software WebGL's pixel workload on CPU-only runners.
    deviceScaleFactor:.5,
    trace:'retain-on-failure',
    screenshot:'only-on-failure',
    video:{mode:'retain-on-failure',size:{width:480,height:270}},
    launchOptions:{args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']}
  },
  projects:[{name:'chromium',use:{browserName:'chromium'}}],
  webServer:{
    command:'npm run build && npm run preview -- --host 127.0.0.1 --port 4173 --strictPort',
    url:'http://127.0.0.1:4173',
    reuseExistingServer:false,
    timeout:60000
  }
})
