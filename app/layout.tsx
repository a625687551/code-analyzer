import './globals.css';

export const metadata = {
  title: 'GitHub 代码分析器',
  description: '一个用于分析和查看 GitHub 项目代码的可视化工具。',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body className="bg-slate-50 text-slate-900 antialiased">
        {children}
      </body>
    </html>
  );
}
