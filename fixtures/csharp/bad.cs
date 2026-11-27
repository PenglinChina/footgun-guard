using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Threading.Tasks;

#nullable disable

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
            actions.Add(() => Console.WriteLine(i));
        }
    }

    public void Deferred(IEnumerable<int> items)
    {
        var query = items.Where(x => x > 0);
        foreach (var x in query) { }
        var count = query.Count();
    }

    public void Blocks(Task<int> task)
    {
        var value = task.Result;
        task.Wait();
    }

    public void Rethrows()
    {
        try
        {
            Console.WriteLine("x");
        }
        catch (Exception ex)
        {
            throw ex;
        }
    }

    public void Subscribe()
    {
        Changed += (s, e) => Console.WriteLine("x");
    }

    public void LockAwait()
    {
        lock (this)
        {
            Task.Delay(1).Wait();
        }
    }

    public void StructLoop()
    {
        var points = new List<Point>();
        foreach (var p in points)
        {
            p.X = 1;
        }
    }

    public void Strings(string a, string b)
    {
        if (a.ToLower() == b) { }
        var index = a.IndexOf("x");
    }

    public void Leaks()
    {
        var stream = new FileStream("a.txt", FileMode.Open);
    }

    public void Parses(string s)
    {
        var value = double.Parse(s);
    }
}
