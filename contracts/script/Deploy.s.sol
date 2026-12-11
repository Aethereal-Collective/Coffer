// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {VendorRegistry} from "../src/VendorRegistry.sol";
import {SilentTender} from "../src/SilentTender.sol";

/// @notice Deploys VendorRegistry and SilentTender to QDay Aevum Testnet (Chain ID 44005).
contract DeployScript is Script {
    address constant DEFAULT_TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;

    function run() external {
        uint256 deployerPk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address deployer = vm.addr(deployerPk);
        address tusd8 = vm.envOr("TUSD8_ADDRESS", DEFAULT_TUSD8);
        address feeRecipient = vm.envOr("FEE_RECIPIENT", deployer);

        console2.log("Deploying SilentTender to chain:", block.chainid);
        console2.log("Deployer:", deployer);
        console2.log("tUSD8:", tusd8);

        vm.startBroadcast(deployerPk);

        VendorRegistry registry = new VendorRegistry(deployer);
        SilentTender tender = new SilentTender(tusd8, address(registry), feeRecipient);
        registry.setSettlementContract(address(tender));

        vm.stopBroadcast();

        console2.log("========================================");
        console2.log("VENDOR_REGISTRY_ADDRESS=", address(registry));
        console2.log("SILENT_TENDER_ADDRESS=", address(tender));
        console2.log("========================================");
    }
}
