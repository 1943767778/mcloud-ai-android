package com.mc.proxy;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.UriMatcher;
import android.database.Cursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;

import java.io.File;
import java.io.FileNotFoundException;

/** 极简 FileProvider：把 app 私有 update 目录下的 APK 分享给系统安装器（纯 android.jar 实现）。 */
public class ApkFileProvider extends ContentProvider {

    public static final String AUTHORITY = "com.mc.proxy.fileprovider";
    private static final UriMatcher MATCHER = new UriMatcher(UriMatcher.NO_MATCH);
    private static final int APK = 1;

    static {
        MATCHER.addURI(AUTHORITY, "update/*", APK);
    }

    public static Uri uriFor(File file) {
        return Uri.parse("content://" + AUTHORITY + "/update/" + file.getName());
    }

    @Override
    public boolean onCreate() { return true; }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (MATCHER.match(uri) != APK) throw new FileNotFoundException("Unsupported uri: " + uri);
        String name = uri.getLastPathSegment();
        File dir = new File(getContext().getExternalFilesDir("update").getAbsolutePath());
        File file = new File(dir, name);
        if (!file.exists()) throw new FileNotFoundException("File not found: " + file);
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override public Cursor query(Uri uri, String[] p, String s, String[] a, String o) { return null; }
    @Override public String getType(Uri uri) { return "application/vnd.android.package-archive"; }
    @Override public Uri insert(Uri uri, ContentValues v) { return null; }
    @Override public int delete(Uri uri, String s, String[] a) { return 0; }
    @Override public int update(Uri uri, ContentValues v, String s, String[] a) { return 0; }
}
