using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Threading.Tasks;

public struct Point
{
    public int X;
}

public class Sample
{
    public event EventHandler Changed;

    public void ForClosure()
    {
        var actions = new List<Action>();
        for (int i = 0; i < 3; i++)
        {
            int captured = i;
            actions.Add(() => Console.WriteLine(captured));
        }
    }

    public void Deferred(IEnumerable<int> items)
    {
        var list = items.Where(x => x > 0).ToList();
        foreach (var x in list) { }
        var count = list.Count;
    }

    public async Task BlocksAsync(Task<int> task)
    {
        var value = await task;
        await Task.Delay(1);
        Console.WriteLine(value);
    }

    public void Rethrows()
    {
        try
        {
            Console.WriteLine("x");
        }
        catch (Exception ex)
        {
            throw;
        }
    }

    public void Subscribe()
    {
        EventHandler handler = (s, e) => Console.WriteLine("x");
        Changed += handler;
        Changed -= handler;
    }

    public async Task LockAsync()
    {
        await Task.Delay(1);
    }

    public void StructLoop()
    {
        var points = new List<Point>();
        for (int i = 0; i < points.Count; i++)
        {
            points[i] = new Point { X = 1 };
        }
    }

    public void Strings(string a, string b)
    {
        if (string.Equals(a, b, StringComparison.OrdinalIgnoreCase)) { }
        var index = a.IndexOf("x", StringComparison.Ordinal);
    }

    public void Leaks()
    {
        using var stream = new FileStream("a.txt", FileMode.Open);
    }

    public void Parses(string s)
    {
        var value = double.Parse(s, CultureInfo.InvariantCulture);
    }
}
