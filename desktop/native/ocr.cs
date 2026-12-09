// 截图的「提取文字」：用 Windows 自带的文字识别（Windows.Media.Ocr，不联网），读一张 PNG，把认出来的字按行输出（UTF-8）。
// 有中文识别就用中文（中文的识别器也认英文和数字），没有就用 Windows 语言设置里的、再没有就用随便一个装了的。
// 退出码：0 成功（可能是空的）；2 这台电脑没装任何识别语言；1 别的错误。只能用 C# 5 的写法（csc 4.x）。
using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using Windows.Foundation;
using Windows.Globalization;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using Windows.Storage;
using Windows.Storage.Streams;

static class Program
{
    static bool IsCjk(char c)
    {
        return (c >= 0x2E80 && c <= 0x9FFF) || (c >= 0xF900 && c <= 0xFAFF) || (c >= 0xFF00 && c <= 0xFFEF) || (c >= 0x3000 && c <= 0x303F);
    }

    // 等 WinRT 的异步操作做完（不用 AsTask：那要 Windows SDK 里才有的 Windows.winmd）
    static T Wait<T>(IAsyncOperation<T> op)
    {
        while (op.Status == AsyncStatus.Started) Thread.Sleep(5);
        if (op.Status != AsyncStatus.Completed) throw new InvalidOperationException("winrt");
        return op.GetResults();
    }

    static OcrEngine PickEngine()
    {
        foreach (var lang in OcrEngine.AvailableRecognizerLanguages)
        {
            if (lang.LanguageTag.StartsWith("zh-Hans", StringComparison.OrdinalIgnoreCase)) return OcrEngine.TryCreateFromLanguage(lang);
        }
        var engine = OcrEngine.TryCreateFromUserProfileLanguages();
        if (engine != null) return engine;
        var first = OcrEngine.AvailableRecognizerLanguages.FirstOrDefault();
        return first == null ? null : OcrEngine.TryCreateFromLanguage(first);
    }

    static int Main(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        if (args.Length != 1 || !File.Exists(args[0])) return 1;
        try
        {
            var engine = PickEngine();
            if (engine == null) return 2;
            var file = Wait(StorageFile.GetFileFromPathAsync(Path.GetFullPath(args[0])));
            using (IRandomAccessStream stream = Wait(file.OpenAsync(FileAccessMode.Read)))
            {
                var decoder = Wait(BitmapDecoder.CreateAsync(stream));
                var bitmap = Wait(decoder.GetSoftwareBitmapAsync(BitmapPixelFormat.Bgra8, BitmapAlphaMode.Premultiplied));
                var result = Wait(engine.RecognizeAsync(bitmap));
                var output = new StringBuilder();
                foreach (var line in result.Lines)
                {
                    // 中文的字之间识别器会加空格，去掉；英文单词之间留着
                    var text = new StringBuilder();
                    string last = null;
                    foreach (var word in line.Words)
                    {
                        var w = word.Text;
                        if (last != null && !(IsCjk(last[last.Length - 1]) && IsCjk(w[0]))) text.Append(' ');
                        text.Append(w);
                        last = w;
                    }
                    output.Append(text.ToString()).Append('\n');
                }
                Console.Out.Write(output.ToString());
            }
            return 0;
        }
        catch (Exception)
        {
            return 1;
        }
    }
}
