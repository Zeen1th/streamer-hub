using System.Text;

namespace StreamerHub.Core.TikTok;

/// <summary>
/// A tiny protobuf wire-format reader and writer: just enough to read the few TikTok LIVE fields the app
/// shows and to build the three frames it sends (enter room, heartbeat, ack). Unknown fields are skipped,
/// so new fields TikTok adds do not break decoding.
/// </summary>
internal ref struct ProtoReader
{
    private readonly ReadOnlySpan<byte> _data;
    private int _pos;

    public ProtoReader(ReadOnlySpan<byte> data)
    {
        _data = data;
        _pos = 0;
    }

    public bool End => _pos >= _data.Length;

    /// <summary>Reads the next tag. Returns false at the end of the message.</summary>
    public bool Next(out int field, out int wireType)
    {
        field = 0;
        wireType = 0;
        if (_pos >= _data.Length) return false;
        var tag = ReadVarint();
        field = (int)(tag >> 3);
        wireType = (int)(tag & 7);
        return field > 0;
    }

    public ulong ReadVarint()
    {
        ulong result = 0;
        var shift = 0;
        while (true)
        {
            if (_pos >= _data.Length) throw new FormatException("truncated varint");
            var b = _data[_pos++];
            result |= (ulong)(b & 0x7F) << shift;
            if ((b & 0x80) == 0) return result;
            shift += 7;
            if (shift > 63) throw new FormatException("varint too long");
        }
    }

    public long ReadInt64() => (long)ReadVarint();

    public bool ReadBool() => ReadVarint() != 0;

    public ReadOnlySpan<byte> ReadBytes()
    {
        var length = (int)ReadVarint();
        if (length < 0 || _pos + length > _data.Length) throw new FormatException("truncated field");
        var slice = _data.Slice(_pos, length);
        _pos += length;
        return slice;
    }

    public string ReadString() => Encoding.UTF8.GetString(ReadBytes());

    public void Skip(int wireType)
    {
        switch (wireType)
        {
            case 0: ReadVarint(); break;
            case 1: Advance(8); break;
            case 2: ReadBytes(); break;
            case 5: Advance(4); break;
            default: throw new FormatException($"unsupported wire type {wireType}");
        }
    }

    private void Advance(int count)
    {
        if (_pos + count > _data.Length) throw new FormatException("truncated field");
        _pos += count;
    }
}

/// <summary>Builds a protobuf message. Zero / empty values are left out, like proto3 does.</summary>
internal sealed class ProtoWriter
{
    private readonly MemoryStream _stream = new();

    public ProtoWriter Varint(int field, ulong value)
    {
        if (value == 0) return this;
        WriteTag(field, 0);
        WriteRawVarint(value);
        return this;
    }

    public ProtoWriter Int64(int field, long value) => Varint(field, (ulong)value);

    public ProtoWriter Bool(int field, bool value) => value ? Varint(field, 1) : this;

    public ProtoWriter String(int field, string? value)
    {
        if (string.IsNullOrEmpty(value)) return this;
        return Bytes(field, Encoding.UTF8.GetBytes(value));
    }

    public ProtoWriter Bytes(int field, ReadOnlySpan<byte> value)
    {
        if (value.IsEmpty) return this;
        WriteTag(field, 2);
        WriteRawVarint((ulong)value.Length);
        _stream.Write(value);
        return this;
    }

    public byte[] ToArray() => _stream.ToArray();

    private void WriteTag(int field, int wireType) => WriteRawVarint(((ulong)field << 3) | (uint)wireType);

    private void WriteRawVarint(ulong value)
    {
        while (value >= 0x80)
        {
            _stream.WriteByte((byte)(value | 0x80));
            value >>= 7;
        }
        _stream.WriteByte((byte)value);
    }
}
