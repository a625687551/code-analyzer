# description
代码分析器是一个基于AI的工具，旨在帮助开发者理解和分析代码库。它利用AI模型来提供代码解释、建议和优化方案，从而提高开发效率和代码质量。

## Run Locally
**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Set env vars in `.env` / `.env.local`:
   - `NEXT_PUBLIC_AI_API_KEY`: your AI key
   - `NEXT_PUBLIC_GIT_WEB_BASE_URL`: Git web base URL (default `https://github.com`)
   - `NEXT_PUBLIC_GIT_API_BASE_URL`: Git API base URL (default `https://api.github.com`)
3. Run the app:
   `npm run dev`
