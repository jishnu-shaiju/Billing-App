package com.shopbilling.app

import android.os.Bundle
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(ShopSqlitePlugin::class.java)
        registerPlugin(BtPrinterPlugin::class.java)
        registerPlugin(ShopFilesPlugin::class.java)
        registerPlugin(ShopBiometricPlugin::class.java)
        registerPlugin(ShopSpeechPlugin::class.java)
        super.onCreate(savedInstanceState)
    }
}
