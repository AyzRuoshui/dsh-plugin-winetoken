// -*- coding: utf-8 -*-
/**
 * 渲染端打包入口（esbuild bundle 源，不直接发布）。
 *
 * 创作工坊/无限画布已整体下线迁移至独立 BeefTV 插件方案，此处仅内联
 * ./update-client.js（L3 更新弹窗纯逻辑）与 ./client.js（底部双账轨胶囊、
 * 账户/Key 管理弹窗、入口切换、更新 Modal 与宿主同步桥），保持单文件零外部相对 require。
 */
const updateClient = require('./update-client.js');

globalThis.__WINETOKEN_BUNDLED_SIBLINGS__ = {
  './update-client.js': updateClient
};

require('./client.js');
