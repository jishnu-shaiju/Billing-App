package com.shopbilling.app

import android.os.Bundle
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(ShopSqlitePlugin::class.java)
        super.onCreate(savedInstanceState)
    }
}
