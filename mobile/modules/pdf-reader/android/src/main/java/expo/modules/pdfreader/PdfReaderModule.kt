package expo.modules.pdfreader

import android.content.Intent
import android.net.Uri
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class PdfReaderModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("PdfReader")

    AsyncFunction("choose") { contentUri: String ->
      val activity = appContext.currentActivity ?: error("No active screen")
      val uri = Uri.parse(contentUri)
      require(uri.scheme == "content" && uri.authority == activity.packageName + ".FileSystemFileProvider")
      val view = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(uri, "application/pdf")
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      check(view.resolveActivity(activity.packageManager) != null) { "No PDF reader installed" }
      // Grant read access to the selected reader only, even if a default reader is set.
      activity.startActivity(Intent.createChooser(view, "Open PDF with"))
    }
  }
}
