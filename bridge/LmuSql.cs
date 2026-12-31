// Runs SQL for Le Mans Ultimate's telemetry files (.duckdb) with the DuckDB library that ships with the game.
// se-bridge.exe --lmu-sql <path of duckdb.dll>: queries on stdin separated by a line with ";;", JSON on stdout, then exit.
// It runs as its own short-lived process, so a problem in here can't touch the live telemetry reader.
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

static class LmuSql {
    [StructLayout(LayoutKind.Sequential)] struct Result { public ulong a, b, c; public IntPtr d, e, f; }
    const string D = "duckdb.dll"; const CallingConvention C = CallingConvention.Cdecl;
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr LoadLibraryW(string f);
    [DllImport(D, CallingConvention = C)] static extern int duckdb_open(IntPtr path, out IntPtr db);
    [DllImport(D, CallingConvention = C)] static extern int duckdb_connect(IntPtr db, out IntPtr con);
    [DllImport(D, CallingConvention = C)] static extern int duckdb_query(IntPtr con, byte[] sql, ref Result r);
    [DllImport(D, CallingConvention = C)] static extern void duckdb_destroy_result(ref Result r);
    [DllImport(D, CallingConvention = C)] static extern IntPtr duckdb_result_error(ref Result r);
    [DllImport(D, CallingConvention = C)] static extern ulong duckdb_column_count(ref Result r);
    [DllImport(D, CallingConvention = C)] static extern ulong duckdb_row_count(ref Result r);
    [DllImport(D, CallingConvention = C)] static extern IntPtr duckdb_value_varchar(ref Result r, ulong col, ulong row);
    [DllImport(D, CallingConvention = C)] static extern void duckdb_free(IntPtr p);

    static string Text(IntPtr p) {
        if (p == IntPtr.Zero) return null;
        int n = 0; while (Marshal.ReadByte(p, n) != 0) n++;
        byte[] b = new byte[n]; Marshal.Copy(p, b, 0, n); return Encoding.UTF8.GetString(b);
    }
    static void Json(StringBuilder sb, string s) {
        if (s == null) { sb.Append("null"); return; }
        sb.Append('"');
        foreach (char ch in s) { if (ch == '"' || ch == '\\') sb.Append('\\').Append(ch); else if (ch < 32) sb.AppendFormat("\\u{0:x4}", (int)ch); else sb.Append(ch); }
        sb.Append('"');
    }
    // one entry per query: {"rows":[[...]]} (every value as text) or {"error":"..."}
    public static int Run(string dll) {
        StringBuilder o = new StringBuilder("["); int rc = 0;
        try {
            if (LoadLibraryW(dll) == IntPtr.Zero) throw new Exception("Could not load " + dll);
            string all = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false)).ReadToEnd().Replace("\r\n", "\n");
            IntPtr db, con;
            if (duckdb_open(IntPtr.Zero, out db) != 0 || duckdb_connect(db, out con) != 0) throw new Exception("DuckDB did not start");
            bool first = true;
            foreach (string q in all.Split(new string[] { "\n;;\n" }, StringSplitOptions.RemoveEmptyEntries)) {
                if (!first) o.Append(","); first = false;
                Result r = new Result();
                if (duckdb_query(con, Encoding.UTF8.GetBytes(q + "\0"), ref r) != 0) { o.Append("{\"error\":"); Json(o, Text(duckdb_result_error(ref r)) ?? "query failed"); o.Append("}"); }
                else {
                    ulong cols = duckdb_column_count(ref r), rows = duckdb_row_count(ref r); o.Append("{\"rows\":[");
                    for (ulong y = 0; y < rows; y++) { o.Append(y > 0 ? ",[" : "[");
                        for (ulong x = 0; x < cols; x++) { if (x > 0) o.Append(","); IntPtr v = duckdb_value_varchar(ref r, x, y); Json(o, Text(v)); if (v != IntPtr.Zero) duckdb_free(v); }
                        o.Append("]"); }
                    o.Append("]}");
                }
                duckdb_destroy_result(ref r);
            }
            o.Append("]");
        } catch (Exception e) { o = new StringBuilder("{\"error\":"); Json(o, e.Message); o.Append("}"); rc = 1; }
        byte[] b = new UTF8Encoding(false).GetBytes(o.ToString());
        using (Stream s = Console.OpenStandardOutput()) s.Write(b, 0, b.Length);
        return rc;
    }
}
