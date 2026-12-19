package io.akeyo.partloom.open;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ComponentName;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.provider.OpenableColumns;

import java.util.Locale;

/** A file association for the installed Chrome web app. No storage or network permissions. */
public final class OpenSTL extends Activity {
    private static final String STUDIO = "https://3d.akeyo.io/";
    private static final String META = "org.chromium.webapk.shell_apk.";
    private static final int MAX_BYTES = 15 * 1024 * 1024;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        Intent incoming = getIntent();
        Uri uri = incoming.getData();
        if (!Intent.ACTION_VIEW.equals(incoming.getAction()) || uri == null
                || !"content".equals(uri.getScheme())) {
            finish();
            return;
        }
        new Thread(() -> {
            boolean valid = validFile(uri);
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed()) return;
                if (valid) open(uri);
                else explain("Choose one readable .stl file up to 15 MB.", null);
            });
        }).start();
    }

    private boolean validFile(Uri uri) {
        String[] columns = {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
        try (Cursor c = getContentResolver().query(uri, columns, null, null, null)) {
            if (c == null || !c.moveToFirst()) return false;
            int name = c.getColumnIndex(columns[0]), size = c.getColumnIndex(columns[1]);
            String label = name < 0 ? uri.getLastPathSegment() : c.getString(name);
            return label != null && label.toLowerCase(Locale.ROOT).endsWith(".stl")
                    && (size < 0 || c.isNull(size) || c.getLong(size) <= MAX_BYTES);
        } catch (RuntimeException denied) {
            return false;
        }
    }

    private ComponentName findStudio(Intent send) {
        PackageManager pm = getPackageManager();
        for (ResolveInfo candidate : pm.queryIntentActivities(send,
                PackageManager.MATCH_DEFAULT_ONLY | PackageManager.GET_META_DATA)) {
            ActivityInfo info = candidate.activityInfo;
            String pkg = info.packageName;
            if (!pkg.startsWith("org.chromium.webapk.") || info.metaData == null) continue;
            try {
                Bundle app = pm.getApplicationInfo(pkg, PackageManager.GET_META_DATA).metaData;
                if (app == null || !(STUDIO+"app.webmanifest").equals(app.getString(META+"webManifestUrl"))
                        || !(STUDIO+"share-stl").equals(info.metaData.getString(META+"shareAction")))
                    continue;
                String source = pm.getInstallerPackageName(pkg);
                if ("com.android.vending".equals(source) || "com.android.chrome".equals(source))
                    return new ComponentName(pkg, info.name);
            } catch (PackageManager.NameNotFoundException | IllegalArgumentException missing) {
                // An install was removed while the chooser was open.
            }
        }
        return null;
    }

    private void open(Uri uri) {
        // Construct a fresh single-file intent. Never relay arbitrary extras or grant write access.
        Intent send = new Intent(Intent.ACTION_SEND).setType("model/stl")
                .putExtra(Intent.EXTRA_STREAM, uri)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        send.setClipData(ClipData.newRawUri("STL", uri));
        try {
            ComponentName target = findStudio(send);
            if (target != null) {
                startActivity(send.setComponent(target));
                finish();
                return;
            }
            explain("Install Partloom from Chrome first. If already installed, choose Partloom in the share sheet.", send);
        } catch (RuntimeException denied) {
            explain("Open Partloom and use Import STL to select this file.", null);
        }
    }

    private void explain(String text, Intent send) {
        AlertDialog.Builder dialog = new AlertDialog.Builder(this).setTitle("Partloom STL")
                .setMessage(text).setNegativeButton(android.R.string.cancel, null)
                .setOnDismissListener(d -> finish());
        if (send != null) {
            dialog.setPositiveButton("Share", (d, w) -> {
                try { startActivity(Intent.createChooser(send, "Share STL")); }
                catch (RuntimeException unavailable) { finish(); }
            });
            dialog.setNeutralButton("Open site", (d, w) -> {
                try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(STUDIO))); }
                catch (RuntimeException unavailable) { finish(); }
            });
        }
        dialog.show();
    }
}
