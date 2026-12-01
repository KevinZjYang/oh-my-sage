#!/usr/bin/env node
/**
 * 计算镜像的下一个版本号：查 Docker Hub 上已发布的 tag，取最大版本 patch + 1。
 *
 * 用法：node scripts/next-image-version.mjs [--owner <Docker Hub 用户>] [--repos a,b]
 *
 * 只把版本号写到 stdout（供 CI 取值），说明信息一律走 stderr。
 * 拿不到 Docker Hub 数据时直接失败（退出码 1）——静默回退到 0.1.0 会把更老的
 * 版本号重新发布一遍，比构建失败更难排查。
 */

import process from 'node:process';

const DEFAULT_OWNER = process.env.DOCKERHUB_USERNAME || 'kevinzjyang';
const DEFAULT_REPOS = ['oh-my-sage-web', 'oh-my-sage-mcp'];
/** 只认三段式版本号，:latest / sha / 其他别名不参与计算 */
const VERSION_TAG = /^v?(\d+)\.(\d+)\.(\d+)$/;
const MAX_PAGES = 5;
const PAGE_SIZE = 100;

function log(message) {
    process.stderr.write(`${message}\n`);
}

function parseArgs(argv) {
    const options = {owner: DEFAULT_OWNER, repos: DEFAULT_REPOS};
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--owner') options.owner = argv[++i];
        else if (arg === '--repos') options.repos = (argv[++i] || '').split(',').filter(Boolean);
        else if (arg === '--help' || arg === '-h') {
            log('用法：node scripts/next-image-version.mjs [--owner <Docker Hub 用户>] [--repos a,b]');
            process.exit(0);
        } else {
            log(`忽略未知参数：${arg}`);
        }
    }
    if (options.repos.length === 0) options.repos = DEFAULT_REPOS;
    return options;
}

function compareVersion(a, b) {
    for (let i = 0; i < 3; i++) {
        if (a[i] !== b[i]) return a[i] - b[i];
    }
    return 0;
}

async function collectTags(owner, repo) {
    const tags = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
        const url = `https://hub.docker.com/v2/repositories/${owner}/${repo}/tags?page_size=${PAGE_SIZE}&page=${page}&ordering=last_updated`;
        const response = await fetch(url, {headers: {Accept: 'application/json'}});
        // 404 = 仓库还没建过（首次构建），当作没有任何 tag
        if (response.status === 404) {
            log(`${owner}/${repo}：Docker Hub 上还没有这个仓库`);
            return tags;
        }
        if (!response.ok) {
            throw new Error(`查询 ${owner}/${repo} 的 tag 失败：HTTP ${response.status}`);
        }
        const data = await response.json();
        const results = Array.isArray(data?.results) ? data.results : [];
        for (const tag of results) {
            if (typeof tag?.name === 'string') tags.push(tag.name);
        }
        if (results.length < PAGE_SIZE) return tags;
    }
    log(`警告：${owner}/${repo} 的 tag 超过 ${MAX_PAGES * PAGE_SIZE} 个，只统计了最近的这些`);
    return tags;
}

async function main() {
    const {owner, repos} = parseArgs(process.argv.slice(2));

    let max = null;
    for (const repo of repos) {
        const tags = await collectTags(owner, repo);
        const versions = tags
            .map(name => VERSION_TAG.exec(name))
            .filter(Boolean)
            .map(match => [Number(match[1]), Number(match[2]), Number(match[3])]);
        const repoMax = versions.sort(compareVersion).at(-1);
        log(`${owner}/${repo}：${tags.length} 个 tag，最大版本 ${repoMax ? repoMax.join('.') : '（无）'}`);
        if (repoMax && (!max || compareVersion(repoMax, max) > 0)) max = repoMax;
    }

    const next = max ? [max[0], max[1], max[2] + 1] : [0, 1, 0];
    log(`下一个镜像版本：${next.join('.')}`);
    process.stdout.write(next.join('.'));
}

main().catch(error => {
    log(`计算镜像版本失败：${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
});
